import { Module, type DynamicModule } from '@nestjs/common';
import type { CoreOptions } from './core.config.js';
import { CoreController } from './core.controller.js';
import { CoreService } from './core.service.js';
import { SessionGuard } from './session.guard.js';

const CORE_OPTIONS = Symbol('LIFEOS_CORE_OPTIONS');

@Module({})
export class CoreModule {
  static register(options: CoreOptions): DynamicModule {
    return {
      module: CoreModule,
      controllers: [CoreController],
      providers: [
        { provide: CORE_OPTIONS, useValue: options },
        {
          provide: CoreService,
          useFactory: (coreOptions: CoreOptions) => new CoreService(coreOptions),
          inject: [CORE_OPTIONS],
        },
        SessionGuard,
      ],
    };
  }
}
