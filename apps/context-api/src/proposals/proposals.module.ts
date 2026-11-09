import {
  BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Inject, Module, NotFoundException, Param,
  ParseUUIDPipe, Post, Query, Req, UnauthorizedException, type OnApplicationShutdown, type Type,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ContextError, type ProposalService, type ResponseRequest } from '@ruple/context-server';
import { requestContext } from '@ruple/platform-server';
import { ListProposalsQuery, RecordRoutineReactionDto, RespondToProposalDto } from './proposals.dto';

// Proposal query and response API under /api/v1/context/proposals. The shared auth guard applies.
// The owner is always the server-verified identity; user values in the request are never used.

const PROPOSALS = Symbol('ProposalService');
const SHUTDOWN = Symbol('ProposalsShutdown');

type Request = Parameters<typeof requestContext>[0];

function principalOf(request: Request) {
  const principal = requestContext(request).principal;
  if (!principal) throw new UnauthorizedException();
  return principal;
}

async function answer<T>(work: Promise<T>): Promise<T> {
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

@ApiTags('context-proposals')
@ApiBearerAuth()
@Controller('context/proposals')
class ProposalsController {
  constructor(@Inject(PROPOSALS) private readonly proposals: ProposalService) {}

  @Get()
  list(@Req() request: Request, @Query() query: ListProposalsQuery) {
    return answer(this.proposals.list(principalOf(request).userId, query.status ?? 'proposed'));
  }

  @Get(':proposalId')
  get(@Req() request: Request, @Param('proposalId', new ParseUUIDPipe()) proposalId: string) {
    return answer(this.proposals.get(principalOf(request).userId, proposalId));
  }

  @Post(':proposalId/responses')
  @HttpCode(200)
  respond(
    @Req() request: Request,
    @Param('proposalId', new ParseUUIDPipe()) proposalId: string,
    @Body() body: RespondToProposalDto,
  ) {
    return answer(this.proposals.respond(principalOf(request), proposalId, body as ResponseRequest));
  }
}

// Track B reports what happened to an approved routine, so later proposals can respect it.
@ApiTags('context-routine-reactions')
@ApiBearerAuth()
@Controller('context/routine-reactions')
class RoutineReactionsController {
  constructor(@Inject(PROPOSALS) private readonly proposals: ProposalService) {}

  @Post()
  @HttpCode(200)
  record(@Req() request: Request, @Body() body: RecordRoutineReactionDto) {
    return answer(this.proposals.recordReaction(principalOf(request), body));
  }
}

class ProposalsLifetime implements OnApplicationShutdown {
  constructor(@Inject(SHUTDOWN) private readonly shutdown: () => Promise<void>) {}
  onApplicationShutdown() { return this.shutdown(); }
}

export function createProposalsModule(proposals: ProposalService, shutdown: () => Promise<void> = async () => {}): Type {
  @Module({
    controllers: [ProposalsController, RoutineReactionsController],
    providers: [{ provide: PROPOSALS, useValue: proposals }, { provide: SHUTDOWN, useValue: shutdown }, ProposalsLifetime],
  })
  class ProposalsModule {}
  return ProposalsModule;
}
