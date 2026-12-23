import type {FlowNodeContext,FlowActionResult} from './NodeContext.js';
import {resolveMutationTargets} from './RecordMutationTargets.js';
import {standardDocumentLineTotals,prepareDocumentLineMutation,recalculateDocumentLineTotals} from './DocumentFinancialGuard.js';
export async function executeDeleteRecordsNode(context:FlowNodeContext):Promise<FlowActionResult>{
 const {tenantId,userId,client,records}=context;
 const {objectApi,targets}=await resolveMutationTargets(context);
 const lineTotalsConfig=(objectApi==='QuotationLine'||objectApi==='InvoiceLine')
  ?context.node.config.documentLineTotals??await standardDocumentLineTotals(context,objectApi):null;
      for(const record of targets){
        if(typeof record.Id!=='string')throw new Error('Invalid Delete Records target');
        const lineMutation=lineTotalsConfig
          ?await prepareDocumentLineMutation(context,lineTotalsConfig,record.Id,{}):null;
        await records.remove(tenantId,userId,objectApi,record.Id,client);
        if(lineMutation)await recalculateDocumentLineTotals(context,lineTotalsConfig,lineMutation.oldParent??lineMutation.newParent);
      }
 return {handled:true,clearHistory:true};
}
