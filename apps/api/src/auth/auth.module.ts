import { Module, type DynamicModule } from '@nestjs/common';
import type { AuthOptions } from './auth.config.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';

const AUTH_OPTIONS = Symbol('LIFEOS_AUTH_OPTIONS');

@Module({})
export class AuthModule {
  static register(options: AuthOptions): DynamicModule {
    return {
      module: AuthModule,
      global: true,
      controllers: [AuthController],
      providers: [
        { provide: AUTH_OPTIONS, useValue: options },
        {
          provide: AuthService,
          useFactory: (authOptions: AuthOptions) => new AuthService(authOptions),
          inject: [AUTH_OPTIONS],
        },
      ],
      exports: [AuthService],
    };
  }
}
