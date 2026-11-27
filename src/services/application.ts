import { createPlanner } from '../state/planner';
import { createLocalRepository } from './local-repository';
import { createMockRunner } from './mock/backup-runner';
import { createDemoDataSource } from './mock/demo-data';

export const planner = createPlanner({
  repository: createLocalRepository(),
  runner: createMockRunner(),
  demo: createDemoDataSource(),
});
