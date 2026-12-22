import { calendarTime } from '../../../packages/domain/src/time.ts';
import { canAccess, type AccessContext, type Action } from '../../../packages/permissions/src/index.ts';

export type Draft = {title:string; body:string; date:string; sensitivity:1|2|3};
export type Entry = Draft & {id:string;workspaceId:string;version:number; archived:boolean; updatedAt:number};

export function previewOwner(id:string):AccessContext {
  return {
    principal:{id:'preview',type:'OWNER',active:true},
    membership:{workspaceId:id,principalId:'preview',active:true,revokedAt:null},
    workspace:{id,ownerId:'preview',active:true},
    session:{principalId:'preview',expiresAt:Number.MAX_SAFE_INTEGER,revokedAt:null},
    grants:[]
  };
}

// Synthetic, tab-local preview only. Never load real data or persist browser state here.
export function createArchive(){
  const entries=new Map<string,Entry>();
  const submitted=new Map<string,string>();
  const audit:{id:string;action:Action;version:number;at:number;workspaceId:string}[]=[];
  function check(ctx:AccessContext,row:Entry,action:Action){
    return canAccess(ctx,{workspaceId:row.workspaceId,id:row.id,type:row.archived?'EVENT':'INBOX',sensitivity:row.sensitivity},action,'preview',Date.now());
  }
  function validate(d:Draft):Draft{
    if(!d.title.trim() || d.title.length>120 || d.body.length>10000 || !calendarTime(d.date) || ![1,2,3].includes(d.sensitivity))
      throw new Error('请填写标题并检查日期，可用 2024、2024-05 或 2024-05-01。');
    return {title:d.title.trim(),body:d.body.trim(),date:d.date.trim(),sensitivity:d.sensitivity};
  }
  function save(row:Entry,action:Action){
    if(action==='DELETE')entries.delete(row.id);
    else entries.set(row.id,row);
    audit.push({id:row.id,workspaceId:row.workspaceId,action,version:row.version,at:row.updatedAt});
  }
  return {
    submit(ctx:AccessContext,draft:Draft,key:string){
      const row={...validate(draft),id:crypto.randomUUID(),workspaceId:ctx.workspace.id,archived:false,version:1,updatedAt:Date.now()};
      if(!key.trim() || !check(ctx,row,'CREATE')) throw new Error('无法提交到当前空间。');
      const scope=JSON.stringify([row.workspaceId,ctx.principal.id,key]);
      const previous=submitted.get(scope);
      if(previous) return previous;
      submitted.set(scope,row.id);
      save(row,'CREATE');
      return row.id;
    },
    change(ctx:AccessContext,ref:Entry,operation:'edit'|'archive'|'delete',draft:Draft=ref){
      const old=entries.get(ref.id);
      const action=operation==='delete'?'DELETE':'UPDATE';
      if(!old || !check(ctx,old,action)) throw new Error('记录不可用。');
      if(old.version!==ref.version) throw new Error('记录已更新，请重新打开。');
      const next={...old,...(operation==='edit'?validate(draft):{}),archived:old.archived||operation==='archive',version:old.version+1,updatedAt:Date.now()};
      if(!check(ctx,next,operation==='archive'?'CREATE':action)) throw new Error('没有操作权限。');
      save(next,action);
    },
    list(ctx:AccessContext,query='',timeline=false){
      const keyword=query.trim().toLowerCase();
      return [...entries.values()].filter(row=>check(ctx,row,'READ') && (!timeline||row.archived) &&
        [row.title,row.date,row.body].some(value=>value.toLowerCase().includes(keyword)))
        .sort((a,b)=>(timeline?b.date.localeCompare(a.date):0)||b.updatedAt-a.updatedAt)
        .map(row=>({...row}));
    },
    history(ctx:AccessContext){
      return audit.filter(event=>event.workspaceId===ctx.workspace.id &&
        ctx.principal.type==='OWNER' && canAccess(ctx,{workspaceId:event.workspaceId,id:event.id,type:'MEMORY',sensitivity:3},'READ','audit',Date.now())).map(event=>({...event}));
    }
  };
}
