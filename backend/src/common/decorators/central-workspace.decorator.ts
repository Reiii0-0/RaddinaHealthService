import { SetMetadata } from '@nestjs/common';

export const CENTRAL_WORKSPACE = 'rhs:central-workspace';
export const CentralWorkspace = () => SetMetadata(CENTRAL_WORKSPACE, true);
