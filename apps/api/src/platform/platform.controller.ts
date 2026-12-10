import { Controller, Get } from '@nestjs/common';
import { CurrentPlatformAdmin, PlatformOnly } from '../auth/auth.decorators';
import { PLATFORM_ROLE_MODULES, PlatformAccess } from './platform.types';

@Controller('platform')
export class PlatformController {
  @Get('me')
  @PlatformOnly('overview')
  me(@CurrentPlatformAdmin() admin: PlatformAccess) {
    return { userId: admin.userId, role: admin.role, modules: PLATFORM_ROLE_MODULES[admin.role] };
  }
}
