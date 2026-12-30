import {describe,expect,it} from 'vitest';
import {
  hasHoviyatPeerFlag,
  isHoviyatSavedDialog,
  normalizeHoviyatPeerRestrictions,
  resolveHoviyatDialogKind
} from './peerSemantics';

describe('HOVIYAT peer semantics adapter',()=>{
  it('uses the upstream Web K dialog kinds for users and Saved Messages',()=>{
    expect(resolveHoviyatDialogKind(21,99,undefined)).toBe('chat');
    expect(resolveHoviyatDialogKind(99,99,undefined)).toBe('saved');
    expect(resolveHoviyatDialogKind(99,99,123)).toBe('savedDialog');
    expect(isHoviyatSavedDialog(99,99,123)).toBe(true);
    expect(isHoviyatSavedDialog(21,99,123)).toBe(false);
  });

  it('derives group and channel kinds from actual HOVIYAT peer flags',()=>{
    expect(resolveHoviyatDialogKind(-10,99,undefined)).toBe('group');
    expect(resolveHoviyatDialogKind(-11,99,undefined,{isChannel:true})).toBe('channel');
    expect(resolveHoviyatDialogKind(-12,99,undefined,{isMegagroup:true,isChannel:true})).toBe('megagroup');
    expect(resolveHoviyatDialogKind(-13,99,7,{isMonoforum:true})).toBe('monoforum_thread');
  });

  it('normalizes missing peer restriction data to an empty list',()=>{
    const restrictions=[{platform:'all',reason:'test'}];
    expect(normalizeHoviyatPeerRestrictions({restriction_reason:restrictions})).toBe(restrictions);
    expect(normalizeHoviyatPeerRestrictions(undefined)).toEqual([]);
    expect(normalizeHoviyatPeerRestrictions({restriction_reason:{}})).toEqual([]);
  });

  it('reads gigagroup/monoforum flags only from channel-shaped peers',()=>{
    expect(hasHoviyatPeerFlag({_:'channel',pFlags:{gigagroup:true}},'gigagroup')).toBe(true);
    expect(hasHoviyatPeerFlag({_:'chat',pFlags:{gigagroup:true}},'gigagroup')).toBe(false);
    expect(hasHoviyatPeerFlag({_:'channel',pFlags:{monoforum:true}},'monoforum')).toBe(true);
  });
});
