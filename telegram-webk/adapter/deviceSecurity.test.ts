import {beforeEach,describe,expect,it,vi} from 'vitest';

const mocks=vi.hoisted(()=>{
  const state:{platform:string;row:any;calls:any[];onAuth:any}= {
    platform:'web',
    row:{screenshot_shield:false},
    calls:[],
    onAuth:null
  };
  return {
    state,
    getUser:vi.fn(async()=>({data:{user:{id:'00000000-0000-4000-8000-000000000101'}},error:null})),
    nativeSet:vi.fn(async({enabled}:{enabled:boolean})=>{
      state.calls.push(enabled);
      return {enabled,nativeProtected:true};
    }),
    nativeGet:vi.fn(async()=>({enabled:false,nativeProtected:true}))
  };
});

vi.mock('@capacitor/core',()=>({
  Capacitor:{getPlatform:()=>mocks.state.platform},
  registerPlugin:()=>({
    setScreenshotProtection:mocks.nativeSet,
    getScreenshotProtection:mocks.nativeGet
  })
}));

vi.mock('./supabaseClient',()=>({
  hoviyatSupabase:{
    auth:{
      getUser:mocks.getUser,
      onAuthStateChange:(callback:any):{data:{subscription:{unsubscribe:()=>void}}}=>{mocks.state.onAuth=callback;return {data:{subscription:{unsubscribe:()=>undefined}}};}
    },
    from:()=> {
      const chain:any={
        select:()=>chain,
        eq:()=>chain,
        maybeSingle:async():Promise<{data:any;error:any}>=>({data:mocks.state.row,error:null}),
        upsert:async(value:any):Promise<{data:any;error:any}>=>{mocks.state.row={...mocks.state.row,...value};return {data:mocks.state.row,error:null};}
      };
      return chain;
    }
  }
}));

import {getScreenshotShieldState,initializeDeviceSecurity,setScreenshotShield,setSensitiveSurfaceProtection} from './deviceSecurity';

describe('HOVIYAT device screenshot protection',()=>{
  beforeEach(()=>{
    mocks.state.platform='web';
    mocks.state.row={screenshot_shield:false};
    mocks.state.calls.length=0;
    mocks.nativeSet.mockClear();
    mocks.getUser.mockClear();
  });

  it('loads the persisted user preference without claiming browser screenshot blocking',async()=>{
    mocks.state.row={screenshot_shield:true};
    const result=await getScreenshotShieldState();
    expect(result).toEqual({enabled:true,nativeProtected:false});
  });

  it('persists a change only for the authenticated account',async()=>{
    const result=await setScreenshotShield(true);
    expect(mocks.state.row.screenshot_shield).toBe(true);
    expect(result.enabled).toBe(true);
    expect(result.nativeProtected).toBe(false);
    expect(mocks.getUser).toHaveBeenCalled();
  });

  it('uses the Android native FLAG_SECURE bridge and confirms its result',async()=>{
    mocks.state.platform='android';
    const result=await setScreenshotShield(true);
    expect(mocks.nativeSet).toHaveBeenCalledWith({enabled:true});
    expect(result).toEqual({enabled:true,nativeProtected:true});
  });

  it('forces protection while a sensitive surface is active even when the saved preference is off',async()=>{
    mocks.state.platform='android';
    const result=await setSensitiveSurfaceProtection('secret-chat',true);
    expect(mocks.nativeSet).toHaveBeenLastCalledWith({enabled:true});
    expect(result.nativeProtected).toBe(true);
  });

  it('fails closed during initialization when the stored preference cannot be loaded',async()=>{
    mocks.state.platform='android';
    mocks.getUser.mockRejectedValueOnce(new Error('offline'));
    const state=await initializeDeviceSecurity();
    expect(state.enabled).toBe(true);
    expect(mocks.nativeSet).toHaveBeenCalledWith({enabled:true});
  });
});
