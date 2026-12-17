'use strict';

const { readFileSync } = require('fs');
const { spawnSync } = require('child_process');

const PATTERNS = [
  { name: 'RSA private key block', re: new RegExp('-----BEGIN RSA PRIVATE ' + 'KEY-----') },
  { name: 'AWS access key ID (AKIA...)', re: /AKIA[0-9A-Z]{16}/ },
  {
    name: 'API key followed by 64-hex secret',
    re: /api[_-]?key(?:[_:=\s]*["']?[0-9a-fA-F]{64})/i
  },
  {
    name: 'secret/token assignment followed by 64-hex value',
    re: /(?:secret|token|password|passwd|pwd)[_-]?(?:[_:=\s]*["']?[0-9a-fA-F]{64})/i
  },
  {
    // Compound camelCase names (secretKey, privateKey, myApiKey, ...) are not
    // caught above: after the embedded keyword the pattern expects a separator,
    // but a trailing Key/Secret/Token segment blocks it. Require an unmistakable
    // compound name plus either a long (>=20 char) quoted value or a bare 32+ hex
    // value, so ordinary *Key literals (storageKey, ratingKey) do not fire.
    name: 'camelCase secret-key assignment (long quoted or 32+ hex value)',
    re: /\b[a-z0-9_]*?(?:apiKey|secretKey|privateKey|accessKey|clientSecret|accessToken|authToken|refreshToken|sessionToken|awsSecretAccessKey|hmacSecret)\s*[:=]\s*(?:["'][A-Za-z0-9_+\-\/=]{20,}["']|[0-9a-fA-F]{32,})/i
  },
  { name: 'password assignment', re: /password\s*[:=]\s*["'][^"']+["']/i }
];

function listScanFiles() {
  // Scan tracked AND untracked-but-not-ignored files so a secret cannot hide in an
  // uncommitted file; --exclude-standard keeps .gitignored artifacts out of scope.
  const result = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' });
  if (result.status !== 0) {
    process.stderr.write(`check_secret_patterns: git ls-files failed: ${result.stderr || result.error}\n`);
    process.exit(2);
  }
  return result.stdout.split('\n').filter(Boolean);
}

function isIgnoredPath(file) {
  const normalized = file.replace(/\\/g, '/').toLowerCase();
  if (normalized.includes('/.github/') || normalized.startsWith('.github/')) return true;
  // Segment match only (e.g. the test/ directory or a file literally named
  // test(s)); a bare substring would skip unrelated names such as
  // src/test_utils.js or src/simulator_utils.js and let a secret hide there.
  // Fixture/simulator support files live under test/, so the test segment above
  // already covers them without a substring carve-out.
  if (/(^|\/)(test|tests|fixtures?|simulators?)(\/|$)/.test(normalized)) return true;
  return false;
}

function scanFile(file) {
  let content;
  try {
    content = readFileSync(file, 'utf8');
  } catch (error) {
    return [];
  }
  const hits = [];
  for (const pattern of PATTERNS) {
    const flags = pattern.re.flags.includes('g') ? pattern.re.flags : `${pattern.re.flags}g`;
    const re = new RegExp(pattern.re.source, flags);
    let match;
    while ((match = re.exec(content)) !== null) {
      const line = content.slice(0, match.index).split('\n').length;
      const start = Math.max(0, match.index - 48);
      const end = Math.min(content.length, match.index + match[0].length + 48);
      const snippet = content.slice(start, end).replace(/\s+/g, ' ').trim();
      hits.push(`${file}:${line}: ${pattern.name} -> ${snippet}`);
    }
  }
  return hits;
}

const failures = [];
for (const file of listScanFiles()) {
  if (isIgnoredPath(file)) continue;
  failures.push(...scanFile(file));
}

if (failures.length > 0) {
  process.stderr.write('secret-pattern scan: FAIL\n');
  for (const failure of failures) process.stderr.write(`  ${failure}\n`);
  process.exit(1);
}

process.stdout.write('secret-pattern scan: PASS\n');
