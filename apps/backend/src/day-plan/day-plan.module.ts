import { ExecutionController } from './execution.controller';
import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma.module';
import { DayPlanService } from './day-plan.service';
import { DayPlanController } from './day-plan.controller';
@Module({ imports: [PrismaModule], providers: [DayPlanService], controllers: [DayPlanController, ExecutionController] })
export class DayPlanModule {}
