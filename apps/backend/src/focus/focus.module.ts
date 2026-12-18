import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma.module';
import { FocusController } from './focus.controller';
import { FocusService } from './focus.service';

@Module({ imports: [PrismaModule], controllers: [FocusController], providers: [FocusService] })
export class FocusModule {}
