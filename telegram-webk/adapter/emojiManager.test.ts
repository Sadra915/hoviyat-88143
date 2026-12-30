import {beforeEach,describe,expect,it,vi} from 'vitest';

const mocks=vi.hoisted(()=>({
  state:{recentEmoji:['😄'],recentCustomEmoji:['123'],emojiVariants:{'👍':2}} as Record<string,any>,
  dispatch:vi.fn(async(method:string,args:unknown[])=>{
    if(method==='pushToState') mocks.state[String(args[0])]=args[1];
  }),
  events:[] as Array<[string,unknown]>
}));
vi.mock('./stateStore',()=>({
  readHoviyatState:()=>mocks.state,
  dispatchHoviyatStateManager:mocks.dispatch
}));
vi.mock('@helpers/emojiSkinTone',()=>({
  getEmojiSkinToneBase:(emoji:string)=>emoji.replace(/[🏻🏼🏽🏾🏿]/gu,''),
  getEmojiSkinToneVariants:()=>({baseEmoji:'👍',variants:['👍','👍🏻','👍🏼','👍🏽','👍🏾','👍🏿']})
}));
vi.mock('@lib/richTextProcessor/fixEmoji',()=>({default:(emoji:string)=>emoji}));
vi.mock('@lib/rootScope',()=>({
  default:{dispatchEvent:(name:string,value:unknown)=>mocks.events.push([name,value])}
}));
import {HoviyatEmojiManager} from './emojiManager';

describe('HOVIYAT native emoji adapter',()=>{
  let manager:HoviyatEmojiManager;
  beforeEach(()=>{
    mocks.state={
      recentEmoji:['😄'],
      recentCustomEmoji:['123'],
      emojiVariants:{'👍':2}
    };
    mocks.dispatch.mockClear();
    mocks.events.length=0;
    manager=new HoviyatEmojiManager();
  });

  it('reads recent native and custom emoji preferences from HOVIYAT state',async()=>{
    await expect(manager.getRecentEmojis('native')).resolves.toEqual(['😄']);
    await expect(manager.getRecentEmojis('custom')).resolves.toEqual(['123']);
  });

  it('searches the pinned local Unicode catalog without an MTProto keyword request',async()=>{
    const result=await manager.prepareAndSearchEmojis({q:'grinning'});
    expect(result.length).toBeGreaterThan(0);
    expect(result[0]).toEqual({emoji:'😀'});
  });

  it('supports common Persian search terms through local aliases',async()=>{
    const result=await manager.prepareAndSearchEmojis({q:'خوشحال'});
    expect(result.some(item=>item.emoji==='😀')).toBe(true);
  });

  it('persists recent emoji additions and removals and emits UI events',async()=>{
    await manager.pushRecentEmoji({emoji:'😀'});
    expect(mocks.state.recentEmoji[0]).toBe('😀');
    expect(mocks.events[mocks.events.length-1]?.[0]).toBe('emoji_recent');

    await manager.deleteRecentEmoji({emoji:'😀'});
    expect(mocks.state.recentEmoji).not.toContain('😀');
    expect((mocks.events[mocks.events.length-1]?.[1] as any).deleted).toBe(true);
  });

  it('persists skin-tone selection and emits the native emoji_variant event',async()=>{
    await manager.saveEmojiVariant('👍',4);
    expect(mocks.state.emojiVariants['👍']).toBe(4);
    expect(mocks.events[mocks.events.length-1]).toEqual(['emoji_variant',{
      baseEmoji:'👍',emoji:'👍🏾',tone:4
    }]);
  });

  it('does not fabricate custom emoji documents or sticker groups',async()=>{
    await expect(manager.getCustomEmojiDocuments(['1','2'])).resolves.toEqual([undefined,undefined]);
    expect(manager.getCachedCustomEmojiDocuments(['1'])).toEqual([undefined]);
    await expect(manager.getCustomEmojiDocument('1')).resolves.toBeUndefined();
    expect(manager.getCustomEmojis()).toEqual([]);
    expect(manager.getEmojiGroups('esg')).toEqual([]);
  });
});
