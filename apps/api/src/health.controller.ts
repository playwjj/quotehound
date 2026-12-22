import { Controller, Get } from '@nestjs/common';

@Controller()
export class HealthController {
  @Get('healthz')
  healthz(): { status: string; service: string } {
    return { status: 'ok', service: 'quotehound-api' };
  }
}
