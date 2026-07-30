#!/usr/bin/env node
// ELECTRON_RUN_AS_NODE is set persistently at the Windows user-env level on this machine
// (for some other tool) and forces electron.exe to behave as plain Node. Setting it to an
// empty string (e.g. via `cross-env VAR=`) still leaves the key present and crashes Electron's
// V8 snapshot init — it must be actually deleted from the child process's environment, which
// only a real spawn (not shell env syntax) can reliably do cross-platform.
import { spawn } from "child_process";

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const [cmd, ...args] = process.argv.slice(2);
const child = spawn(cmd, args, { stdio: "inherit", env, shell: true });
child.on("exit", (code) => process.exit(code ?? 0));
