import { Module } from '@nestjs/common';
import { KeenableService } from './keenable.service';

@Module({
  providers: [KeenableService],
  exports: [KeenableService],
})
export class WebSearchModule {}
