// Runs each tool server against stub tools with payloads that create a
// marker file if any shell ever runs them. The stubs print what they
// got, so the tests that accept text also prove it arrives whole.
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const tools = require('../tool-server');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'odyssey-test-'));
const marker = path.join(dir, 'marker');
beforeEach(() => fs.rmSync(marker, { force: true }));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

// Payloads cover single quotes, single quotes escaped as \', double
// quotes, command substitution, a separator, and a newline.
const PAYLOADS = [
  `'); touch ${marker} #`,
  `'; touch ${marker}; '`,
  `\\'; touch ${marker}; \\'`,
  `$(touch ${marker})`,
  `\`touch ${marker}\``,
  `x; touch ${marker}`,
  `x" ; touch ${marker} ; "`,
  `x\ntouch ${marker}`,
];

// Writes an executable sh script and returns its path.
const stub = (file, body) => {
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return file;
};

// FPTaylor's stand-in fails unless --tmp-base-dir names the input
// file's own directory, then prints that directory and the input.
const fptaylor = stub(path.join(dir, 'fptaylor'), [
  '[ "$3" = --tmp-base-dir ] || exit 1',
  '[ "$4" = "$(dirname "$5")" ] || exit 1',
  'printf "%s\\n" "$4"',
  'cat "$5"',
].join('\n'));

// FPBench's stand-in prints its language, then the file it exports.
const fpbench = stub(path.join(dir, 'fpbench'),
  'printf "%s\\n" "$3"; cat "$4"');

// GPU-FPX's stand-ins: compiling records the expression, the program
// prints it, and each parser passes it through.
const gpu = path.join(dir, 'gpu');
fs.mkdirSync(gpu);
stub(path.join(gpu, 'compile-odyssey.sh'), 'printf "%s" "$1" > expression');
stub(path.join(gpu, 'cuda_program'), 'cat expression');
for (const parser of ['analyzer', 'detector']) {
  fs.writeFileSync(path.join(gpu, `${parser}_result_parser.py`),
    'import sys\nsys.stdout.write(sys.stdin.read())\n');
}

const listening = (server) => new Promise((resolve) => {
  if (server.listening) {
    resolve();
  } else {
    server.once('listening', resolve);
  }
});

const close = (server) => new Promise((resolve) => {
  server.closeAllConnections();
  server.close(resolve);
});

// Starts a tool's server on a free port, posts body to /exec, and
// returns the status and the parsed reply.
const post = async (tool, binaryPath, body) => {
  const server = tools.runServer(0, tools[tool], binaryPath);
  await listening(server);
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/exec`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, reply: await res.json() };
  } finally {
    await close(server);
  }
};

// Posts each body in turn, failing at the first one a shell ran, and
// returns the replies so the caller can check them after.
const postEach = async (tool, binaryPath, bodies) => {
  const replies = [];
  for (const body of bodies) {
    replies.push(await post(tool, binaryPath, body));
    assert.ok(!fs.existsSync(marker), `a shell ran ${JSON.stringify(body)}`);
  }
  return replies;
};

test('FPTaylor gets its input whole, in a private tmp dir', async () => {
  const bodies = PAYLOADS.map((text) => ({ fptaylorInput: text }));
  const replies = await postEach('fptaylor', fptaylor, bodies);
  const tmps = replies.map(({ reply }) => reply.stdout.split('\n')[0]);
  replies.forEach(({ status, reply }, i) => {
    assert.strictEqual(status, 200);
    assert.ok(!fs.existsSync(tmps[i]), `${tmps[i]} was left behind`);
    assert.strictEqual(reply.stdout, `${tmps[i]}\n${PAYLOADS[i]}`);
  });
  assert.strictEqual(new Set(tmps).size, tmps.length);
});

test('FPBench gets its formulas and lang whole', async () => {
  const bodies = PAYLOADS.map((text) => ({ formulas: [text], lang: text }));
  const replies = await postEach('fpbench', fpbench, bodies);
  replies.forEach(({ status, reply }, i) => {
    assert.strictEqual(status, 200);
    assert.strictEqual(reply.stdout, `${PAYLOADS[i]}\n${PAYLOADS[i]}`);
  });
});

const NOT_ARITHMETIC = [
  ...PAYLOADS,
  ...Array.from(';{}[]#"\'\\\n<>%:?', (c) => `x ${c} 1.0`),
];

for (const tool of ['gpufpxAnalyzer', 'gpufpxDetector']) {
  test(`${tool} compiles arithmetic only`, async () => {
    // The GPU tests share the stubs; start with nothing compiled.
    fs.rmSync(path.join(gpu, 'expression'), { force: true });
    const expression =
      '((double) M_PI) * sqrt((x + 1.0)) / pow(x, 2.0) - 1e-05';
    const ok = await post(tool, gpu, { formulas: [expression] });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.reply.stdout, expression);
    const bodies = [
      ...NOT_ARITHMETIC.map((text) => ({ formulas: [text] })),
      // A second formula would land on a line of its own.
      { formulas: ['x', 'y'] },
    ];
    const replies = await postEach(tool, gpu, bodies);
    for (const { status } of replies) {
      assert.strictEqual(status, 400);
    }
    // Refused text never reached the compile step.
    const compiled = fs.readFileSync(path.join(gpu, 'expression'), 'utf8');
    assert.strictEqual(compiled, expression);
  });
}

test('a server listens on loopback by default', async () => {
  const server = tools.runServer(0, tools.fptaylor, fptaylor);
  await listening(server);
  try {
    assert.strictEqual(server.address().address, '127.0.0.1');
  } finally {
    await close(server);
  }
});
