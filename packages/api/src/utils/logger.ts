/**
 * @file src/utils/logger.ts
 * @description Winston logger: colourised console in development, JSON files in dev/prod,
 * silent under NODE_ENV=test. Reads process.env directly so it never creates an import cycle.
 */

import winston from "winston";

const { combine, timestamp, printf, colorize, errors, json } = winston.format;

const NODE_ENV = process.env.NODE_ENV || "development";
const isTest = NODE_ENV === "test";

const consoleFormat = printf(({ level, message, timestamp, stack }) => {
  const msg = `${timestamp} [${level}]: ${message}`;
  return stack ? `${msg}\n${stack}` : msg;
});

const transports: winston.transport[] = [
  new winston.transports.Console({
    silent: isTest && !process.env.TEST_LOGS,
    format:
      NODE_ENV === "production"
        ? combine(timestamp(), errors({ stack: true }), json())
        : combine(colorize(), timestamp({ format: "YYYY-MM-DD HH:mm:ss" }), errors({ stack: true }), consoleFormat),
  }),
];

if (!isTest && process.env.LOG_TO_FILE !== "false") {
  transports.push(
    new winston.transports.File({
      filename: process.env.LOG_FILE || "logs/app.log",
      format: combine(timestamp(), json()),
      maxsize: 10 * 1024 * 1024,
      maxFiles: 5,
    }),
    new winston.transports.File({
      filename: process.env.LOG_ERROR_FILE || "logs/error.log",
      level: "error",
      format: combine(timestamp(), errors({ stack: true }), json()),
      maxsize: 10 * 1024 * 1024,
      maxFiles: 5,
    })
  );
}

export const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || "info",
  defaultMeta: { service: "acadivo-api" },
  transports,
});

export default logger;
