import { mock } from "bun:test"
import * as childProcess from "node:child_process"

const { spawn, spawnSync } = childProcess
// Use real subprocesses and pipes, but a portable executable instead of a shell script.
mock.module("node:child_process", () => ({
  ...childProcess,
  spawnSync: (_binary: string, _args: string[], options: childProcess.SpawnSyncOptions) =>
    spawnSync(process.execPath, ["-e", 'console.log(" V..... libx264")'], options),
  spawn: (_binary: string, _args: string[], options: childProcess.SpawnOptions) =>
    spawn(process.execPath, ["-e", 'console.error("fake encoder broke"); process.exit(1)'], options),
}))
