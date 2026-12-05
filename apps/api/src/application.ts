import 'reflect-metadata';
import { ConsoleLogger, LogLevel } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { BACKEND_CONFIG, BackendConfig, ConfigOptions } from './config/backend.config';
import { HttpMeasurements } from './metrics/http-measurements';
import { requestIdentity } from './auth/factory-principal';

export async function createApplication(options: ConfigOptions = {}) {
  const app = await NestFactory.create(AppModule.register(options), { logger: false });
  const config = app.get<BackendConfig>(BACKEND_CONFIG);
  const levels: Record<BackendConfig['logLevel'], LogLevel[]> = {
    silent: [], error: ['error'], warn: ['error', 'warn'],
    info: ['error', 'warn', 'log'], debug: ['error', 'warn', 'log', 'debug', 'verbose'],
  };
  app.useLogger(new ConsoleLogger({ json: true, logLevels: levels[config.logLevel] }));
  app.enableCors({ origin: config.corsOrigins });
  app.use((_request: unknown,_response: unknown,next:()=>void)=>requestIdentity(next));
  const measurements = app.get(HttpMeasurements);
  app.use(measurements.middleware.bind(measurements));
  app.enableShutdownHooks();
  return app;
}
