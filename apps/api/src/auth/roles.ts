import { SetMetadata } from '@nestjs/common';
import type { Role } from '@quotehound/shared';

export const ROLES = 'roles';
export const READ_ONLY = 'readOnly';

/**
 * Who may call a route besides administrators, who may call everything.
 * Without it, reads are open to all staff and writes to administrators only.
 */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);
/** A POST that only looks something up: open to all staff and not audited. */
export const ReadOnly = () => SetMetadata(READ_ONLY, true);
