const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const { exec, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const util = require('util');
const execPromise = util.promisify(exec);
const execFilePromise = util.promisify(execFile);

// A tool still running after this gets SIGTERM; anything it started
// keeps running.
const RUN_LIMITS = { timeout: 120 * 1000 };

// GPU-FPX pastes the expression into the body of a __device__ function.
// One line of names, numbers, arithmetic, parentheses, commas, and
// spaces (what FPBench's cu export puts after `return`) has no `;`,
// brace, bracket, quote, or `#` to add code with, and what it calls
// must be device code.
const CUDA_EXPRESSION_PATTERN = /^[A-Za-z0-9_.+\-*/(), ]+$/;

// Writes text to a file in a fresh private directory, calls use with the
// file's path, and removes the directory however use ends.
const withTextFile = async (text, use) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'odyssey-'));
  const file = path.join(dir, 'input');
  try {
    await fs.promises.writeFile(file, text);
    return await use(file);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
};

const runServer = (port, execCallback, binaryPath, host = '127.0.0.1') => {
  const app = express();
  app.use(cors());
  app.use(bodyParser.urlencoded({ extended: true }));
  app.use(bodyParser.json());

  app.post('/exec', async (req, res) => {
    try {
      await execCallback(req, res, binaryPath);
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: e.toString() });
    }
  });

  const server = app.listen(port, host, () => {
    console.log(`Server running on ${host}:${port}`);
  });
  return server;
};

// FPTaylor writes and runs helper programs in its tmp directory, so it
// gets the request's private directory, never the shared /tmp.
const fptaylorCallback = async (req, res, binaryPath) => {
  const input = req.body;
  const { stdout } = await withTextFile(input.fptaylorInput, (file) =>
    execFilePromise(binaryPath, [
      '--log-base-dir', '/dev/null',
      '--tmp-base-dir', path.dirname(file),
      file,
    ], RUN_LIMITS)
  );
  res.json({ stdout });
};

const fpbenchCallback = async (req, res, binaryPath) => {
  const input = req.body;
  const formulas = input.formulas.join("\n");
  const lang = input.lang;
  console.log(lang);

  const { stdout } = await withTextFile(formulas, (file) =>
    execFilePromise(binaryPath, ['export', '--lang', lang, file, '-'],
      RUN_LIMITS)
  );
  res.json({ stdout });
};


/********************************************************/

//to run GPU-FPX analyzer
const gpufpxAnalyzerCallback = async (req, res, binaryPath) => {
  const input = req.body;
  const formulas = input.formulas.join("\n");
  if (!CUDA_EXPRESSION_PATTERN.test(formulas)) {
    res.status(400).json({ error: 'not an arithmetic CUDA expression' });
    return;
  }

  try {
      // First command - compile
      const { stdout: compileOutput } = await execFilePromise(
          './compile-odyssey.sh', [formulas],
          { ...RUN_LIMITS, cwd: binaryPath }
      );

      // Second command - run analyzer with preload; this shell line is
      // fixed text, run in binaryPath.
      const { stdout: analyzerOutput } = await execPromise(
          'LD_PRELOAD=./analyzer.so ./cuda_program | python3 analyzer_result_parser.py',
          { ...RUN_LIMITS, shell: '/bin/bash', cwd:binaryPath }
      );

      res.json({ stdout: analyzerOutput });
  } catch (e) {
      console.error(e);
      res.status(500).json({ error: e.toString() });
  }
};

//to run GPU-FPX detector
const gpufpxDetectorCallback = async (req, res, binaryPath) => {
  const input = req.body;
  const formulas = input.formulas.join("\n");
  if (!CUDA_EXPRESSION_PATTERN.test(formulas)) {
    res.status(400).json({ error: 'not an arithmetic CUDA expression' });
    return;
  }

  try {
      // First command - compile
      const { stdout: compileOutput } = await execFilePromise(
        './compile-odyssey.sh', [formulas],
        { ...RUN_LIMITS, cwd: binaryPath }
    );

      // Second command - run detector with preload; this shell line is
      // fixed text, run in binaryPath.
      const { stdout: detectorOutput } = await execPromise(
        'LD_PRELOAD=./detector.so ./cuda_program | python3 detector_result_parser.py',
        { ...RUN_LIMITS, shell: '/bin/bash', cwd:binaryPath }
    );

      res.json({ stdout: detectorOutput });
  } catch (e) {
      console.error(e);
      res.status(500).json({ error: e.toString() });
  }
};



/*********************************************************/
const logCallback = async (req, res) => {
  const logData = req.body;
  const logEntry = JSON.stringify(logData) + '\n';

  fs.appendFile('/home/pavpan/odyssey/server/logs.txt', logEntry, (err) => {
    if (err) {
      console.error('Failed to write to log file', err);
      res.status(500).json({ error: 'Failed to log data' });
    } else {
      res.sendStatus(200); // Log saved successfully
    }
  });
};
// Export the server function and callbacks
module.exports = {
  runServer,
  fptaylor: fptaylorCallback,
  fpbench: fpbenchCallback,
  gpufpxAnalyzer:gpufpxAnalyzerCallback,
  gpufpxDetector:gpufpxDetectorCallback,
  log: logCallback
};

// Command-line interface
if (require.main === module) {
  const argv = require('minimist')(process.argv.slice(2));
  const port = argv.port || 8000;
  const toolName = argv.tool;
  const binaryPath = argv.path;

  if (!toolName || !binaryPath) {
    console.error('Usage: node tool-server.js --port PORT --tool TOOL_NAME --path PATH_TO_BINARY [--host HOST]');
    process.exit(1);
  }

  const callback = module.exports[toolName];

  if (!callback) {
    console.error(`Tool ${toolName} not found`);
    process.exit(1);
  }

  runServer(port, callback, binaryPath, argv.host);
}
