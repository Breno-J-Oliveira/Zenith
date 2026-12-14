import { ChatModule } from '../chat/chat.module';
import { Module } from '@nestjs/common';
import { AIController } from './ai.controller';
import { AIService } from './ai.service';
import { GoalsModule } from '../goals/goals.module';
import { RoutinesModule } from '../routines/routines.module';
import { SchedulerModule } from '../scheduler/scheduler.module';

@Module({
  imports: [GoalsModule, RoutinesModule, SchedulerModule, ChatModule],
  controllers: [AIController],
  providers: [AIService],
})
export class AIModule {}
