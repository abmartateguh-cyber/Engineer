/**
 * OmniEng IPC Security Validator & Input Sanitizer
 *
 * Implements strict type checking, prototype pollution stripping,
 * path traversal guards, and finite numerical bounds for all Electron IPC channels.
 * Directly mitigates CWE-20, CWE-22, CWE-400, and CWE-1321.
 */

'use strict';

const fs = require('fs');
const path = require('path');

class IPCValidator {
  /**
   * Deeply sanitizes an object by recursively stripping __proto__, constructor, and prototype.
   * Prevents Prototype Pollution (CWE-1321).
   * @param {*} input
   * @returns {*} Clean sanitized copy
   */
  static sanitize(input) {
    if (input === null || typeof input !== 'object') {
      return input;
    }

    // Preserve binary IPC payloads so their declared buffer schema can enforce size limits.
    if (Buffer.isBuffer(input)) {
      return Buffer.from(input);
    }
    if (input instanceof Uint8Array) {
      return new Uint8Array(input);
    }

    if (Array.isArray(input)) {
      return input.map((item) => IPCValidator.sanitize(item));
    }

    const clean = {};
    for (const key of Object.keys(input)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        continue; // Strip pollution vectors
      }
      clean[key] = IPCValidator.sanitize(input[key]);
    }
    return clean;
  }

  /**
   * Validates that all numeric properties in the given object are finite and non-NaN.
   * Prevents numerical solver destabilization (CWE-20).
   * @param {Object} obj
   * @param {string[]} requiredFields
   * @throws {Error} If any field is missing or non-finite
   */
  static validateFiniteNumbers(obj, requiredFields = []) {
    if (!obj || typeof obj !== 'object') {
      throw new Error('Invalid input: payload must be a non-null object');
    }

    for (const field of requiredFields) {
      const val = obj[field];
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        throw new Error(`Security Validation Error: Field '${field}' must be a finite number (received: ${val})`);
      }
    }
    return true;
  }

  /**
   * Validates lexical path containment for a file export path (CWE-22).
   * This does not resolve filesystem symlinks; callers must use safe directory handles
   * or separately enforce symlink policy before writing files.
   * @param {string} targetPath
   * @param {string} allowedBaseDir
   * @returns {string} Lexically confined absolute path
   */
  static sanitizePath(targetPath, allowedBaseDir) {
    if (typeof targetPath !== 'string' || targetPath.trim().length === 0) {
      throw new Error('Invalid path: path must be a non-empty string');
    }
    if (typeof allowedBaseDir !== 'string' || allowedBaseDir.trim().length === 0) {
      throw new Error('Invalid base directory: an allowed path root is required');
    }

    const resolvedBase = path.resolve(allowedBaseDir);
    const resolvedTarget = path.resolve(resolvedBase, targetPath);
    const relativeTarget = path.relative(resolvedBase, resolvedTarget);
    const isOutsideBase =
      relativeTarget === '..' || relativeTarget.startsWith(`..${path.sep}`) || path.isAbsolute(relativeTarget);

    // Compare path segments; string-prefix checks misclassify sibling paths such as "project-evil".
    if (isOutsideBase) {
      throw new Error(`Security Violation: Path traversal attempt detected outside workspace (${targetPath})`);
    }

    return resolvedTarget;
  }

  /**
   * Validates buffer payloads to prevent memory exhaustion / denial of service.
   * @param {Buffer|Uint8Array} buf
   * @param {number} maxBytes
   */
  static validateBuffer(buf, maxBytes = 100 * 1024 * 1024) {
    if (!buf || !(buf instanceof Buffer || buf instanceof Uint8Array)) {
      throw new Error('Invalid payload: expected Buffer or Uint8Array');
    }
    if (buf.length > maxBytes) {
      throw new Error(`Payload Exceeded Security Limit: ${buf.length} bytes exceeds maximum allowed ${maxBytes} bytes`);
    }
    return true;
  }

  /**
   * Checks lexical containment of targetPath inside rootDir without prefix-matching siblings.
   * @param {string} targetPath
   * @param {string} rootDir
   * @returns {boolean}
   */
  static isPathInsideRoot(targetPath, rootDir) {
    const resolvedTarget = path.resolve(targetPath);
    const resolvedRoot = path.resolve(rootDir);
    const rel = path.relative(resolvedRoot, resolvedTarget);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  }

  /**
   * Validates that targetPath (even if non-existent) and every existing or dangling
   * symlink along its path stay inside at least one of allowedRoots.
   * @param {string} targetPath
   * @param {string[]} allowedRoots
   * @returns {{ ok: true, resolvedPath: string } | { ok: false, error: string }}
   */
  static validateContainedPath(targetPath, allowedRoots) {
    if (typeof targetPath !== 'string' || targetPath.trim().length === 0 || targetPath.includes('\0')) {
      return { ok: false, error: 'filePath requires a non-empty valid path string.' };
    }
    if (!Array.isArray(allowedRoots) || allowedRoots.length === 0) {
      return { ok: false, error: 'An allowed root directory is required.' };
    }

    const roots = allowedRoots.map((root) => path.resolve(root));
    const resolved = path.resolve(roots[0], targetPath);
    const lexicalRoot = roots.find((root) => IPCValidator.isPathInsideRoot(resolved, root));
    if (!lexicalRoot) {
      return {
        ok: false,
        error: 'Security Violation: path must remain inside the allowed project workspace or temp root.'
      };
    }

    const realRoots = [];
    for (const root of roots) {
      try {
        realRoots.push(fs.realpathSync(root));
      } catch {
        // ignore non-existent optional root
      }
    }
    if (realRoots.length === 0) {
      return { ok: false, error: 'Allowed root directories do not exist.' };
    }

    const isInsideAnyRealRoot = (candidate) => realRoots.some((r) => IPCValidator.isPathInsideRoot(candidate, r));

    // Walk segments down from lexicalRoot using lstatSync so dangling symlinks cannot escape.
    const verifyCandidate = (candidatePath, candidateRoot, depth) => {
      if (depth > 16) {
        return { ok: false, error: 'Security Violation: excessive symbolic link depth.' };
      }
      const rel = path.relative(candidateRoot, candidatePath);
      const segments = rel ? rel.split(path.sep).filter(Boolean) : [];
      let current = candidateRoot;

      if (!isInsideAnyRealRoot(fs.realpathSync(current))) {
        return { ok: false, error: 'Security Violation: root path escapes allowed root.' };
      }

      for (let i = 0; i < segments.length; i++) {
        current = path.join(current, segments[i]);
        let stat;
        try {
          stat = fs.lstatSync(current);
        } catch (err) {
          if (err && err.code === 'ENOENT') {
            // Remaining segments do not exist yet; current parent is already verified inside realRoots.
            return { ok: true };
          }
          return { ok: false, error: 'Security Violation: path segment could not be inspected safely.' };
        }
        if (stat.isSymbolicLink()) {
          let linkTarget;
          try {
            linkTarget = fs.readlinkSync(current);
          } catch {
            return { ok: false, error: 'Security Violation: unreadable symbolic link.' };
          }
          const resolvedLink = path.resolve(path.dirname(current), linkTarget);
          const matchingRoot = roots.find((r) => IPCValidator.isPathInsideRoot(resolvedLink, r));
          if (!matchingRoot) {
            return {
              ok: false,
              error: 'Security Violation: symbolic link escapes allowed workspace/tmpdir root.'
            };
          }
          const remaining = segments.slice(i + 1).join(path.sep);
          const nextPath = remaining ? path.join(resolvedLink, remaining) : resolvedLink;
          return verifyCandidate(nextPath, matchingRoot, depth + 1);
        }
      }

      if (fs.existsSync(current) && !isInsideAnyRealRoot(fs.realpathSync(current))) {
        return { ok: false, error: 'Security Violation: resolved path escapes allowed workspace/tmpdir root.' };
      }
      return { ok: true };
    };

    try {
      const check = verifyCandidate(resolved, lexicalRoot, 0);
      if (!check.ok) return check;
      return { ok: true, resolvedPath: resolved };
    } catch {
      return { ok: false, error: 'Path could not be resolved inside allowed roots.' };
    }
  }
}

module.exports = { IPCValidator };
