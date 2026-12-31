import {describe,expect,it,vi} from 'vitest';
import {HoviyatApiManager} from './apiManager';

describe('HOVIYAT apiManager adapter',()=>{
  const economy={
    getConfig:vi.fn(()=>({config:true})),
    getAppConfig:vi.fn(()=>({app:true})),
    getThemeParams:vi.fn(()=>({theme:true})),
    setThemeParams:vi.fn((input:any)=>input),
    getPeerColors:vi.fn(()=>({colors:[]})),
    getPeerProfileColors:vi.fn(()=>({profileColors:[]}))
  };

  it('delegates existing application config and theme methods to HOVIYAT services',()=>{
    const manager=new HoviyatApiManager(economy);
    expect(manager.getConfig()).toEqual({config:true});
    expect(manager.getAppConfig()).toEqual({app:true});
    expect(manager.getThemeParams()).toEqual({theme:true});
    expect(manager.setThemeParams({accent:'#f47721'})).toEqual({accent:'#f47721'});
    expect(manager.getPeerColors()).toEqual({colors:[]});
    expect(manager.getPeerProfileColors()).toEqual({profileColors:[]});
  });

  it('returns a real browser-IANA timezone catalogue in the Web K TL shape',()=>{
    const manager=new HoviyatApiManager(economy);
    const result=manager.getTimezonesList();
    const localZone=Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(result._).toBe('help.timezonesList');
    expect(result.hash).toBe(0);
    expect(result.timezones.length).toBeGreaterThan(0);
    expect(result.timezones.some(zone=>zone.id===localZone)).toBe(true);
    expect(result.timezones.every(zone=>
      zone._==='timezone'&&typeof zone.id==='string'&&zone.id.length>0
      &&typeof zone.name==='string'&&zone.name.length>0
      &&Number.isFinite(zone.utc_offset)&&Math.abs(zone.utc_offset)<=18*3600
    )).toBe(true);
    expect(new Set(result.timezones.map(zone=>zone.id)).size).toBe(result.timezones.length);
  });
});
