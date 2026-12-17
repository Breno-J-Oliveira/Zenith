import { Body, Controller, Get, Put, Query } from '@nestjs/common';
import { CurrentUser, ZenithUser } from '../auth/current-user.decorator';
import { DayPlanService } from './day-plan.service';

@Controller('day-plan')
export class DayPlanController {
  constructor(private readonly plans: DayPlanService) {}
  @Get()
  read(@CurrentUser() user: ZenithUser, @Query('date') date: string) {
    return this.plans.read(user.id, date);
  }
  @Put()
  save(@CurrentUser() user: ZenithUser, @Query('date') date: string, @Body() body: unknown) {
    return this.plans.save(user.id, date, body);
  }
}
