/**
 * OmniEng Write-Ahead Log (WAL) & Journaled Autosave Manager
 *
 * Implements crash recovery, periodic autosave, and deterministic journal replay:
 *  - Atomic append of operations: [seq, timestamp, op, payload, sha256]
 *  - Dirty-state tracking and configurable background autosave timer
 *  - Checkpoint rotation: snapshot commit and safe WAL truncation
 *  - Crash detection and recovery replay on startup
 */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class WalAutosaveManager {
  /**
   * @param {Object} options
   * @param {string} options.journalDir Directory where WAL and checkpoints are stored
   * @param {number} [options.autosaveIntervalMs=30000] Interval for periodic autosave
   * @param {number} [options.maxWalSizeBytes=10485760] Maximum WAL size before auto-checkpoint (10MB)
   * @param {Function} [options.checkpointSaver] Callback () => stateObject returning full snapshot
   */
  constructor(options = {}) {
    if (!options.journalDir) {
      throw new TypeError('WalAutosaveManager requires an explicit journalDir');
    }
    this.journalDir = path.resolve(options.journalDir);
    this.autosaveIntervalMs = options.autosaveIntervalMs || 30000;
    this.maxWalSizeBytes = options.maxWalSizeBytes || 10 * 1024 * 1024;
    this.checkpointSaver = options.checkpointSaver || null;

    this.walPath = path.join(this.journalDir, 'journal.wal');
    this.checkpointPath = path.join(this.journalDir, 'checkpoint.json');
    this.crashFlagPath = path.join(this.journalDir, '.crash_active');

    this.sequence = 0;
    this.isDirty = false;
    this.timer = null;
    this.fd = null;

    this._ensureDir();
  }

  _ensureDir() {
    if (!fs.existsSync(this.journalDir)) {
      fs.mkdirSync(this.journalDir, { recursive: true });
    }
  }

  /**
   * Starts the autosave timer and opens the WAL file handle.
   */
  start() {
    this._ensureDir();
    // Mark crash flag so unexpected termination without clean close() is detectable
    if (!fs.existsSync(this.crashFlagPath)) {
      fs.writeFileSync(this.crashFlagPath, JSON.stringify({ startedAt: new Date().toISOString() }));
    }

    if (!this.fd) {
      this.fd = fs.openSync(this.walPath, 'a+');
      this._scanCurrentSequence();
    }

    if (this.autosaveIntervalMs > 0 && !this.timer) {
      this.timer = setInterval(() => {
        if (this.isDirty) {
          this.checkpoint();
        }
      }, this.autosaveIntervalMs);
      if (this.timer.unref) this.timer.unref();
    }
  }

  /**
   * Scans the existing WAL to initialize the current sequence counter.
   */
  _scanCurrentSequence() {
    try {
      if (fs.existsSync(this.walPath)) {
        const content = fs.readFileSync(this.walPath, 'utf8');
        const lines = content.split('\n').filter((l) => l.trim().length > 0);
        for (const line of lines) {
          try {
            const rec = JSON.parse(line);
            if (typeof rec.seq === 'number' && rec.seq > this.sequence) {
              this.sequence = rec.seq;
            }
          } catch {
            // ignore partial line
          }
        }
      }
    } catch {
      this.sequence = 0;
    }
  }

  /**
   * Appends an entry to the WAL file with cryptographic checksum.
   * @param {string} op Operation type (e.g., 'ADD_NODE', 'SET_PROPERTY')
   * @param {*} payload Serializable payload
   * @param {Object} [meta] Optional metadata
   * @returns {Object} Appended record with sequence number and digest
   */
  append(op, payload, meta = {}) {
    if (!this.fd) {
      this.start();
    }

    this.sequence += 1;
    const timestamp = new Date().toISOString();
    const dataString = JSON.stringify(payload);
    const digest = crypto.createHash('sha256').update(dataString, 'utf8').digest('hex');

    const record = {
      seq: this.sequence,
      timestamp,
      op,
      payload,
      meta,
      digest
    };

    const line = JSON.stringify(record) + '\n';
    fs.writeSync(this.fd, line, null, 'utf8');
    fs.fsyncSync(this.fd);

    this.isDirty = true;

    // Check if WAL reached maximum size to trigger automatic checkpoint
    try {
      const stats = fs.fstatSync(this.fd);
      if (stats.size >= this.maxWalSizeBytes) {
        this.checkpoint();
      }
    } catch {
      // Non-fatal
    }

    return record;
  }

  /**
   * Creates an atomic checkpoint: serializes current snapshot to disk and truncates WAL.
   * @param {Object} [explicitSnapshot] Optional snapshot; if omitted, invokes checkpointSaver
   * @returns {boolean} True if checkpoint was created
   */
  checkpoint(explicitSnapshot = null) {
    let snapshot = explicitSnapshot;
    if (!snapshot && typeof this.checkpointSaver === 'function') {
      snapshot = this.checkpointSaver();
    }

    if (!snapshot) {
      return false;
    }

    this._ensureDir();
    const tempPath = this.checkpointPath + '.tmp.' + Date.now();
    const payload = JSON.stringify({
      version: '3.0.0',
      lastSequence: this.sequence,
      timestamp: new Date().toISOString(),
      snapshot
    }, null, 2);

    fs.writeFileSync(tempPath, payload, 'utf8');
    fs.renameSync(tempPath, this.checkpointPath);

    // Truncate existing WAL safely
    if (this.fd) {
      fs.closeSync(this.fd);
      this.fd = null;
    }
    fs.writeFileSync(this.walPath, '', 'utf8');
    this.fd = fs.openSync(this.walPath, 'a+');
    this.isDirty = false;

    return true;
  }

  /**
   * Checks if an unclean termination occurred and retrieves pending WAL records for replay.
   * @returns {{ hasCrash: boolean, snapshot: Object|null, pendingRecords: Array<Object> }}
   */
  detectCrashAndRecover() {
    this._ensureDir();
    const hasCrash = fs.existsSync(this.crashFlagPath);

    let snapshot = null;
    let lastSequence = 0;
    if (fs.existsSync(this.checkpointPath)) {
      try {
        const raw = fs.readFileSync(this.checkpointPath, 'utf8');
        const parsed = JSON.parse(raw);
        snapshot = parsed.snapshot || null;
        lastSequence = parsed.lastSequence || 0;
      } catch (err) {
        // Corrupted checkpoint
        snapshot = null;
      }
    }

    const pendingRecords = [];
    if (fs.existsSync(this.walPath)) {
      try {
        const content = fs.readFileSync(this.walPath, 'utf8');
        const lines = content.split('\n').filter((l) => l.trim().length > 0);
        for (const line of lines) {
          try {
            const rec = JSON.parse(line);
            // Verify integrity
            const expectedDigest = crypto
              .createHash('sha256')
              .update(JSON.stringify(rec.payload), 'utf8')
              .digest('hex');
            if (rec.digest === expectedDigest && rec.seq > lastSequence) {
              pendingRecords.push(rec);
            }
          } catch {
            // Corrupt or truncated trailing record ignored
          }
        }
      } catch {
        // Unreadable WAL
      }
    }

    return {
      hasCrash,
      snapshot,
      pendingRecords
    };
  }

  /**
   * Replays uncommitted WAL records using an application callback.
   * @param {Function} applyRecord Callback (record) => void
   * @returns {number} Count of successfully replayed records
   */
  replay(applyRecord) {
    if (typeof applyRecord !== 'function') {
      throw new TypeError('Replay requires an applyRecord function');
    }
    const recovery = this.detectCrashAndRecover();
    let replayed = 0;
    for (const rec of recovery.pendingRecords) {
      applyRecord(rec);
      replayed += 1;
    }
    return replayed;
  }

  /**
   * Cleanly closes the manager, clears timer, removes crash flag, and closes fd.
   */
  close() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.fd) {
      fs.closeSync(this.fd);
      this.fd = null;
    }
    if (fs.existsSync(this.crashFlagPath)) {
      try {
        fs.unlinkSync(this.crashFlagPath);
      } catch {
        // Ignore
      }
    }
  }
}

module.exports = { WalAutosaveManager };
