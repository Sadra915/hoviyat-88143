export type HoviyatDialogKind=
  |'unknown'|'saved'|'savedDialog'|'community'|'monoforum'|'monoforum_thread'
  |'botforum_thread'|'megagroup'|'channel'|'group'|'chat';

type PeerFlags={
  isCommunity?:boolean;
  isMonoforum?:boolean;
  isBotforum?:boolean;
  isMegagroup?:boolean;
  isChannel?:boolean;
};

export function isHoviyatSavedDialog(peerId:number|undefined,selfPeerId:number|undefined,threadId:unknown):boolean {
  return peerId!==undefined&&selfPeerId!==undefined&&peerId===selfPeerId&&Boolean(threadId);
}

export function resolveHoviyatDialogKind(
  peerId:number|undefined,
  selfPeerId:number|undefined,
  threadId:unknown,
  flags:PeerFlags={}
):HoviyatDialogKind {
  if(peerId===undefined||!Number.isSafeInteger(peerId)||peerId===0) return 'unknown';
  if(peerId===selfPeerId) return threadId?'savedDialog':'saved';
  if(flags.isCommunity) return 'community';
  if(flags.isMonoforum) return threadId?'monoforum_thread':'monoforum';
  if(flags.isBotforum&&threadId) return 'botforum_thread';
  if(flags.isMegagroup) return 'megagroup';
  if(flags.isChannel) return 'channel';
  return peerId<0?'group':'chat';
}

export function normalizeHoviyatPeerRestrictions(peer:unknown):unknown[] {
  const value=(peer as any)?.restriction_reason;
  return Array.isArray(value)?value:[];
}

export function hasHoviyatPeerFlag(peer:unknown,flag:'gigagroup'|'monoforum'):boolean {
  const value=peer as any;
  return Boolean(value&&(value._==='channel'||value._==='channelForbidden')&&value.pFlags?.[flag]===true);
}
