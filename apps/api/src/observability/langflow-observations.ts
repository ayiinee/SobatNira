import { BadRequestException, Body, Controller, ForbiddenException, Headers, HttpCode, NotFoundException, Post } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { CurrentFactory, FactoryRoles } from '../auth/auth.decorators';
import { FactoryAccess } from '../auth/auth.types';
import { object, uuid } from '../production/production.dto';
import { ExecutionLedger, executionEventId, executionLedgerEnabled } from './execution-ledger';

@Controller('tenants/:tenantId/factories/:factoryId/langflow-execution-observations')
@FactoryRoles('owner')
export class LangflowObservationsController {
  constructor(private readonly ledger: ExecutionLedger) {}

  @Post()
  @HttpCode(200)
  async append(@CurrentFactory() access: FactoryAccess, @Headers('x-poc-secret') supplied: string | undefined,
    @Body() input: unknown) {
    const expected = process.env.SOBATNIRA_POC_GATEWAY_SECRET;
    if (!executionLedgerEnabled() || !expected || Buffer.byteLength(expected) < 32) throw new NotFoundException();
    if (typeof supplied !== 'string' || Buffer.byteLength(supplied) !== Buffer.byteLength(expected) ||
      !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) throw new ForbiddenException();
    const body = object(input, ['request','flow','phase','duration','error']);
    const request = uuid(body.request, 'request'), flow = uuid(body.flow, 'flow');
    const {phase,duration,error} = body;
    if ((phase !== 'start' && phase !== 'finish') ||
      (phase === 'start' && (duration !== null || error !== null)) ||
      (phase === 'finish' && (typeof duration !== 'number' || !Number.isInteger(duration) || duration < 0 || duration > 60_000)) ||
      (error !== null && (typeof error !== 'string' ||
        !['TIMEOUT','HTTP_REJECTED','INVALID_RESPONSE','NETWORK_ERROR'].includes(error))))
      throw new BadRequestException('Observasi Langflow tidak valid.');
    const run = executionEventId('langflow-run', [access.tenantId,access.factoryId,request,flow]);
    await this.ledger.record(access, {event:executionEventId('langflow-phase',[run,phase]),
      run,task:request,correlation:request,source:flow,capability:'langflow',
      state:phase === 'start' ? 'RUNNING' : error ? 'FAILED' : 'SUCCEEDED',
      at:new Date(),attempt:1,duration:duration as number|null,error:error as string|null});
    return {accepted:true};
  }
}
