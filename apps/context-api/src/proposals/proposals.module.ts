import {
  Body, Controller, Get, HttpCode, Inject, Module, Param, ParseUUIDPipe, Post, Query, Req, type OnApplicationShutdown, type Type,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { BriefingService, EvidenceService, PlaceService, ProposalService, ResponseRequest } from '@ruple/context-server';
import { BRIEFING, BriefingController } from '../briefing/briefing.controller';
import { EVIDENCE, EvidenceController } from '../evidence/evidence.controller';
import { PLACES, PlacesController } from '../places/places.controller';
import { answer, principalOf, type Request } from './http';
import { ListProposalsQuery, RecordRoutineReactionDto, RespondToProposalDto } from './proposals.dto';

// Proposal query and response API under /api/v1/context/proposals. The shared auth guard applies.
// The owner is always the server-verified identity; user values in the request are never used.

const PROPOSALS = Symbol('ProposalService');
const SHUTDOWN = Symbol('ProposalsShutdown');

@ApiTags('context-proposals')
@ApiBearerAuth()
@Controller('context/proposals')
class ProposalsController {
  constructor(@Inject(PROPOSALS) private readonly proposals: ProposalService) {}

  @Get()
  list(@Req() request: Request, @Query() query: ListProposalsQuery) {
    const principal = principalOf(request);
    const where = query.surface ? { surface: query.surface, vehicleRef: principal.vehicleId } : undefined;
    return answer(this.proposals.list(principal.userId, query.status ?? 'proposed', where));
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

export function createProposalsModule(
  proposals: ProposalService, evidence?: EvidenceService, shutdown: () => Promise<void> = async () => {}, places?: PlaceService, briefing?: BriefingService,
): Type {
  @Module({
    controllers: [ProposalsController, RoutineReactionsController, ...(evidence ? [EvidenceController] : []), ...(places ? [PlacesController] : []), ...(briefing ? [BriefingController] : [])],
    providers: [
      { provide: PROPOSALS, useValue: proposals }, { provide: SHUTDOWN, useValue: shutdown }, ProposalsLifetime,
      ...(evidence ? [{ provide: EVIDENCE, useValue: evidence }] : []),
      ...(places ? [{ provide: PLACES, useValue: places }] : []),
      ...(briefing ? [{ provide: BRIEFING, useValue: briefing }] : []),
    ],
  })
  class ProposalsModule {}
  return ProposalsModule;
}
