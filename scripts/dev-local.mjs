import { spawn } from 'node:child_process';

const isWin = process.platform === 'win32';
const npmBin = isWin ? 'npm.cmd' : 'npm';

function launch(name, args, extraEnv = {}) {
  const proc = spawn(npmBin, args, {
    stdio: 'inherit',
    shell: isWin,
    env: { ...process.env, ...extraEnv },
  });
  proc.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`[${name}] exited with code ${code}`);
    }
  });
  return proc;
}

console.log('Starting Club Treasury in APP_MODE=local...');
const api = launch('api', ['run', 'dev', '--workspace=@club-treasury/api'], {
  APP_MODE: 'local',
  API_PORT: process.env.API_PORT ?? '4000',
});
const web = launch('web', ['run', 'dev', '--workspace=@club-treasury/web'], {
  NEXT_PUBLIC_APP_MODE: 'local',
  NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000',
});

function shutdown() {
  api.kill();
  web.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
