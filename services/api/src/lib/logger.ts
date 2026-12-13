import { redactSensitiveFields } from '@club-treasury/shared';

export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

export function log(level: LogLevel, message: string, data: Record<string, unknown> = {}): void {
  const safeData = redactSensitiveFields(data);
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    service: process.env.POWERTOOLS_SERVICE_NAME ?? 'club-treasury',
    message,
    ...safeData,
  };
  const line = JSON.stringify(entry);
  if (level === 'ERROR') {
    console.error(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  info: (msg: string, data?: Record<string, unknown>) => log('INFO', msg, data),
  warn: (msg: string, data?: Record<string, unknown>) => log('WARN', msg, data),
  error: (msg: string, data?: Record<string, unknown>) => log('ERROR', msg, data),
};
