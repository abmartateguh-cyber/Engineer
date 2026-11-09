/**
 * OmniEng Transactional Command History & Revision DAG Manager
 *
 * Implements:
 *  - Standard transactional Undo/Redo command pattern with bounded stacks
 *  - Structural DAG Revision History (commits, branches, parent hashing, diffing)
 *  - Deterministic state snapshots with SHA-256 commit IDs
 */

'use strict';

const crypto = require('crypto');

class CommandHistoryManager {
  /**
   * @param {Object} [options]
   * @param {number} [options.maxHistoryLength=200] Maximum undo steps retained in memory
   */
  constructor(options = {}) {
    this.maxHistoryLength = options.maxHistoryLength || 200;
    this.undoStack = [];
    this.redoStack = [];

    // Structural DAG revision history
    this.commits = new Map(); // commitId -> CommitNode
    this.branches = new Map(); // branchName -> commitId
    this.currentBranch = 'main';
    this.headCommitId = null;

    // Initialize root commit if none
    this._initRootCommit();
  }

  _initRootCommit() {
    const rootSnapshot = { initialized: true };
    const rootCommit = this._createCommitNode(
      'Initial root commit',
      'system',
      rootSnapshot,
      null
    );
    this.commits.set(rootCommit.id, rootCommit);
    this.branches.set('main', rootCommit.id);
    this.headCommitId = rootCommit.id;
  }

  /**
   * Generates a deterministic SHA-256 hash for a commit based on parent and snapshot.
   */
  _createCommitNode(message, author, snapshot, parentId) {
    const timestamp = new Date().toISOString();
    const payload = JSON.stringify({
      parentId,
      message,
      author,
      timestamp,
      snapshot
    });
    const id = crypto.createHash('sha256').update(payload, 'utf8').digest('hex');

    return {
      id,
      parentId,
      message,
      author,
      timestamp,
      snapshot
    };
  }

  /**
   * Executes a command and adds it to the undo stack, clearing redo.
   * @param {Object} command
   * @param {string} command.name
   * @param {Function} command.execute
   * @param {Function} command.undo
   * @param {*} [command.data]
   * @returns {*} Result of command.execute()
   */
  execute(command) {
    if (!command || typeof command.execute !== 'function' || typeof command.undo !== 'function') {
      throw new TypeError('Command must provide both execute() and undo() functions');
    }

    const result = command.execute();
    this.undoStack.push(command);
    if (this.undoStack.length > this.maxHistoryLength) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0; // Clear redo on new action
    return result;
  }

  /**
   * Undoes the most recent command.
   * @returns {boolean} True if a command was undone
   */
  undo() {
    if (this.undoStack.length === 0) return false;
    const command = this.undoStack.pop();
    command.undo();
    this.redoStack.push(command);
    return true;
  }

  /**
   * Redoes the most recently undone command.
   * @returns {boolean} True if a command was redone
   */
  redo() {
    if (this.redoStack.length === 0) return false;
    const command = this.redoStack.pop();
    command.execute();
    this.undoStack.push(command);
    return true;
  }

  /**
   * Returns whether undo is available.
   * @returns {boolean}
   */
  canUndo() {
    return this.undoStack.length > 0;
  }

  /**
   * Returns whether redo is available.
   * @returns {boolean}
   */
  canRedo() {
    return this.redoStack.length > 0;
  }

  /**
   * Records a commit into the structural DAG.
   * @param {string} message Commit message
   * @param {string} author Author identifier
   * @param {Object} stateSnapshot State snapshot to commit
   * @returns {string} Commit SHA-256 ID
   */
  commit(message, author, stateSnapshot) {
    const parentId = this.headCommitId;
    const node = this._createCommitNode(message, author, stateSnapshot, parentId);
    this.commits.set(node.id, node);
    this.headCommitId = node.id;
    this.branches.set(this.currentBranch, node.id);
    return node.id;
  }

  /**
   * Checks out a commit by ID, returning its state snapshot.
   * @param {string} commitId
   * @returns {Object} State snapshot
   */
  checkout(commitId) {
    const node = this.commits.get(commitId);
    if (!node) {
      throw new Error(`Commit ID not found: ${commitId}`);
    }
    this.headCommitId = commitId;
    return JSON.parse(JSON.stringify(node.snapshot));
  }

  /**
   * Creates a new branch pointing to the specified commit (or current HEAD).
   * @param {string} branchName
   * @param {string} [fromCommitId]
   */
  createBranch(branchName, fromCommitId = null) {
    const targetCommit = fromCommitId || this.headCommitId;
    if (!this.commits.has(targetCommit)) {
      throw new Error(`Target commit does not exist: ${targetCommit}`);
    }
    this.branches.set(branchName, targetCommit);
  }

  /**
   * Switches active branch to another branch.
   * @param {string} branchName
   * @returns {Object} State snapshot of the branch head
   */
  switchBranch(branchName) {
    if (!this.branches.has(branchName)) {
      throw new Error(`Branch not found: ${branchName}`);
    }
    this.currentBranch = branchName;
    const commitId = this.branches.get(branchName);
    return this.checkout(commitId);
  }

  /**
   * Computes a structural diff between two commits.
   * @param {string} commitIdA
   * @param {string} commitIdB
   * @returns {Object} Added, modified, deleted keys
   */
  diffCommits(commitIdA, commitIdB) {
    const a = this.commits.get(commitIdA);
    const b = this.commits.get(commitIdB);
    if (!a || !b) {
      throw new Error('Both commit IDs must exist to compute a diff');
    }

    const snapA = a.snapshot || {};
    const snapB = b.snapshot || {};

    const added = [];
    const modified = [];
    const deleted = [];

    const keysA = new Set(Object.keys(snapA));
    const keysB = new Set(Object.keys(snapB));

    for (const k of keysB) {
      if (!keysA.has(k)) {
        added.push(k);
      } else if (JSON.stringify(snapA[k]) !== JSON.stringify(snapB[k])) {
        modified.push(k);
      }
    }

    for (const k of keysA) {
      if (!keysB.has(k)) {
        deleted.push(k);
      }
    }

    return {
      commitA: commitIdA,
      commitB: commitIdB,
      added,
      modified,
      deleted
    };
  }

  /**
   * Returns the entire commit graph as an array of commit descriptors.
   * @returns {Array<Object>}
   */
  getHistoryDAG() {
    return Array.from(this.commits.values()).map((c) => ({
      id: c.id,
      parentId: c.parentId,
      message: c.message,
      author: c.author,
      timestamp: c.timestamp,
      isHead: c.id === this.headCommitId
    }));
  }
}

module.exports = { CommandHistoryManager };
