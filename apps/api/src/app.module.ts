import { Module, type DynamicModule } from '@nestjs/common';
import type { AuthOptions } from './auth/auth.config.js';
import { AuthModule } from './auth/auth.module.js';
import type { CoreOptions } from './core/core.config.js';
import { CoreModule } from './core/core.module.js';
import { HealthModule } from './health/health.module.js';

export type AppModuleOptions = {
  auth: AuthOptions;
  core?: CoreOptions;
};

@Module({})
export class AppModule {
  static register(options: AppModuleOptions): DynamicModule {
    return {
      module: AppModule,
      imports: [
        HealthModule.register({
          pool: options.auth.pool,
          ...(options.core === undefined ? {} : { storage: options.core.storage }),
        }),
        AuthModule.register(options.auth),
        ...(options.core === undefined ? [] : [CoreModule.register(options.core)]),
      ],
    };
  }
}
