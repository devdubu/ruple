import {
  BadRequestException, Body, ConflictException, Controller, Get, Inject, Module, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req, Res, type Type,
} from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { requestContext } from '@ruple/platform-server';
import { InteractionError, InteractionService, type Actor, type Clock, type InteractionStore, type Result } from '@ruple/interaction-server';
import { CancelRequestDto, PresentationRequestDto, VehicleActionRequestDto, VehicleReportDto } from './dispatch.dto';

// M5·M6 API. /api/v1/vehicle-actions 와 /api/v1/presentations 아래.
// automation(M4)이 outbox로 보내는 요청과, 차량·폰 화면이 가져가고 보고하는 요청이 같은 두 자원에 모입니다.
// 🚧 서버 사이 신원은 공통 결정 대기: 개발 신원으로 온 M4 요청은 본문의 subjectRef를 소유자로 씁니다.

export type Request = Parameters<typeof requestContext>[0];
export type Reply = { status(code: number): unknown };

export function actorOf(request: Request): Actor {
  const principal = requestContext(request).principal;
  if (!principal) throw new BadRequestException();
  return {
    subjectRef: principal.userId, deviceRef: principal.deviceId ?? null, vehicleRef: principal.vehicleId ?? null,
    dataMode: principal.source === 'development' ? 'test' : 'real',
  };
}

function requireServerCall(request: Request, subjectRef: string) {
  const principal = requestContext(request).principal;
  if (!principal) throw new BadRequestException();
  if (principal.source !== 'development' && principal.userId !== subjectRef) throw new BadRequestException();
}

async function respond(reply: Reply, work: Promise<Result>) {
  try {
    const result = await work;
    reply.status(result.status);
    return result.body;
  } catch (error) {
    if (error instanceof InteractionError) {
      if (error.code === 'not_found') throw new NotFoundException();
      if (error.code === 'invalid') throw new BadRequestException();
      throw new ConflictException();
    }
    throw error;
  }
}

@ApiTags('vehicle-actions')
@ApiBearerAuth()
@Controller('vehicle-actions')
export class VehicleActionsController {
  constructor(@Inject(InteractionService) private readonly service: InteractionService) {}

  /** M4의 VehicleActionRequest. 201 저장, 같은 사건이면 200. */
  @Post()
  receive(@Req() request: Request, @Res({ passthrough: true }) reply: Reply, @Body() body: VehicleActionRequestDto) {
    requireServerCall(request, body.subjectRef);
    return respond(reply, this.service.receiveVehicleAction(body));
  }

  /** M4의 ExecutionCancelRequested. 차량이 아직 가져가지 않았으면 200 취소, 가져갔으면 202 접수. */
  @Post('cancel-requests')
  cancel(@Req() request: Request, @Res({ passthrough: true }) reply: Reply, @Body() body: CancelRequestDto) {
    const principal = requestContext(request).principal;
    if (!principal) throw new BadRequestException();
    // 개발 신원은 M4의 서버 사이 호출 대역으로 믿고(requireServerCall과 같은 규칙), 그 밖에는 작업 주인만 취소를 요청할 수 있습니다.
    return respond(reply, this.service.cancelRequest(body, { subjectRef: principal.userId, serverCall: principal.source === 'development' }));
  }

  /** 차량 화면이 자기 차량의 열린 작업을 가져갑니다. 처음 가져가면 전달됨(sent). */
  @Get()
  list(@Req() request: Request, @Res({ passthrough: true }) reply: Reply) {
    return respond(reply, this.service.listVehicleActions(actorOf(request)).then((items) => ({ status: 200, body: { items } })));
  }

  /** 차량 화면의 보고. 201 반영, 같은 reportRef면 200. */
  @Post(':id/reports')
  report(@Req() request: Request, @Res({ passthrough: true }) reply: Reply, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: VehicleReportDto) {
    return respond(reply, this.service.reportVehicleAction(actorOf(request), id, body));
  }
}

@ApiTags('presentations')
@ApiBearerAuth()
@Controller('presentations')
export class PresentationsController {
  constructor(@Inject(InteractionService) private readonly service: InteractionService) {}

  /** M4의 PresentationRequest(알림). 201 저장, 같은 사건이면 200. */
  @Post()
  receive(@Req() request: Request, @Res({ passthrough: true }) reply: Reply, @Body() body: PresentationRequestDto) {
    requireServerCall(request, body.subjectRef);
    return respond(reply, this.service.receivePresentation(body));
  }

  /** 기기 화면이 자기 알림을 가져갑니다. 처음 가져가는 기기에 전달 기록이 남고 M4로 전달 결과가 갑니다. */
  @Get()
  @ApiQuery({ name: 'device', enum: ['phone', 'car'], required: false, description: '가져가는 기기 종류. 기본 phone' })
  list(@Req() request: Request, @Res({ passthrough: true }) reply: Reply, @Query('device') device = 'phone') {
    if (device !== 'phone' && device !== 'car') throw new BadRequestException();
    return respond(reply, this.service.listPresentations(actorOf(request), device).then((items) => ({ status: 200, body: { items } })));
  }
}

export function createDispatchModule(store: InteractionStore, clock: Clock): Type {
  @Module({ controllers: [VehicleActionsController, PresentationsController], providers: [{ provide: InteractionService, useValue: new InteractionService(store, clock) }] })
  class DispatchModule {}
  return DispatchModule;
}
