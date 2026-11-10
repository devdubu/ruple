import { BadRequestException, ConflictException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ContextError } from '@ruple/context-server';
import { requestContext } from '@ruple/platform-server';

export type Request = Parameters<typeof requestContext>[0];

export function principalOf(request: Request) {
  const principal = requestContext(request).principal;
  if (!principal) throw new UnauthorizedException();
  return principal;
}

/**
 * The one place that decides whose data a caller may read. Service-to-service identity is still undecided, so only a
 * development identity may name another user; when the decision is made, this function is what changes.
 */
export function subjectFor(request: Request, requestedUserId?: string) {
  const principal = principalOf(request);
  if (requestedUserId && requestedUserId !== principal.userId && principal.source !== 'development') throw new NotFoundException();
  return requestedUserId ?? principal.userId;
}

export async function answer<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof ContextError) {
      if (error.code === 'NOT_FOUND') throw new NotFoundException();
      if (error.code === 'CONFLICT') throw new ConflictException();
      throw new BadRequestException();
    }
    throw error;
  }
}
