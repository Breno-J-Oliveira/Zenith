import { Body, Controller, Get, Post } from '@nestjs/common';
import { CurrentUser, ZenithUser } from '../auth/current-user.decorator';
import { FocusService } from './focus.service';

@Controller('focus-sessions')
export class FocusController {
  constructor(private readonly focus: FocusService) {}

  @Get()
  history(@CurrentUser() user: ZenithUser) {
    return this.focus.history(user.id);
  }

  @Post()
  record(@CurrentUser() user: ZenithUser, @Body() body: unknown) {
    return this.focus.record(user.id, body);
  }
}
