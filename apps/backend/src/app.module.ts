import { FocusModule } from './focus/focus.module';
import { DayPlanModule } from './day-plan/day-plan.module';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { apiThrottleOptions } from './api-security';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma.module';
import { AIModule } from './ai/ai.module';
import { GoalsModule } from './goals/goals.module';
import { TasksModule } from './tasks/tasks.module';
import { RoutinesModule } from './routines/routines.module';
import { SchedulerModule } from './scheduler/scheduler.module';
import { CalendarModule } from './calendar/calendar.module';
import { PagesModule } from './pages/pages.module';
import { DatabasesModule } from './databases/databases.module';
import { ChatModule } from './chat/chat.module';
import { NotificationsModule } from './notifications/notifications.module';
import { AuthModule } from './auth/auth.module';
import { SearchModule } from './search/search.module';
import { UploadsModule } from './uploads/uploads.module';
import { ExportModule } from './export/export.module';
import { NexusAuthGuard } from './auth/auth.guard';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: process.env.ZENITH_TEST_BACKEND === 'true',
    }),
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: apiThrottleOptions,
    }),
    PrismaModule,
    DayPlanModule,
    FocusModule,
    AuthModule,
    AIModule,
    GoalsModule,
    TasksModule,
    RoutinesModule,
    SchedulerModule,
    CalendarModule,
    PagesModule,
    DatabasesModule,
    ChatModule,
    NotificationsModule,
    SearchModule,
    UploadsModule,
    ExportModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    // Guard global — protege todas as rotas por defeito.
    // Rotas públicas devem usar @Public().
    {
      provide: APP_GUARD,
      useClass: NexusAuthGuard,
    },
    // The auth guard sets the account identity before rate limiting.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule {}
