import { Module } from '@nestjs/common';
import { ProjectContractorsController } from './project-contractors.controller';
import { ProjectContractorsService } from './project-contractors.service';

// Projects Documents Hub contractor registry (migration 131). DatabaseService comes from the global DatabaseModule.
@Module({
  controllers: [ProjectContractorsController],
  providers: [ProjectContractorsService],
  exports: [ProjectContractorsService],
})
export class ProjectContractorsModule {}
