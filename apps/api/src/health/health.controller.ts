import { Controller, Get } from '@nestjs/common';

@Controller('health')
export class HealthController {
  @Get('live')
  live(): { status: 'ok'; service: 'lifeos-api' } {
    return { status: 'ok', service: 'lifeos-api' };
  }

  @Get('ready')
  ready(): { status: 'ready'; checks: { process: 'ok' } } {
    // Database and storage readiness checks will be added only after
    // their connections and security policies are explicitly implemented.
    return { status: 'ready', checks: { process: 'ok' } };
  }
}
