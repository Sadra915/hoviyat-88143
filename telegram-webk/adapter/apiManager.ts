type EconomyApiSurface = {
  getConfig: (...args:any[])=>any;
  getAppConfig: (...args:any[])=>any;
  getThemeParams: (...args:any[])=>any;
  setThemeParams: (...args:any[])=>any;
  getPeerColors: (...args:any[])=>any;
  getPeerProfileColors: (...args:any[])=>any;
};

/**
 * HOVIYAT implementation of the UI-facing apiManager contract.
 * App/theme metadata remains backed by the existing HOVIYAT economy/config
 * adapter. Telegram's help.getTimezonesList RPC is replaced by the browser's
 * own IANA timezone database, not by a fabricated fixed list.
 */
export class HoviyatApiManager {
  constructor(private readonly economy:EconomyApiSurface) {}

  getConfig(...args:any[]):any { return this.economy.getConfig(...args); }
  getAppConfig(...args:any[]):any { return this.economy.getAppConfig(...args); }
  getThemeParams(...args:any[]):any { return this.economy.getThemeParams(...args); }
  setThemeParams(...args:any[]):any { return this.economy.setThemeParams(...args); }
  getPeerColors(...args:any[]):any { return this.economy.getPeerColors(...args); }
  getPeerProfileColors(...args:any[]):any { return this.economy.getPeerProfileColors(...args); }

  getTimezonesList():{_:'help.timezonesList';hash:number;timezones:Array<{
    _:'timezone';id:string;name:string;utc_offset:number
  }>} {
    const intl=Intl as typeof Intl & {supportedValuesOf?:(key:'timeZone')=>string[]};
    let ids:string[]=[];
    try {
      ids=intl.supportedValuesOf?.('timeZone')||[];
    } catch {
      ids=[];
    }

    let browserZone:string|undefined;
    try {
      browserZone=Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      browserZone=undefined;
    }

    ids=[...new Set([...ids,browserZone||'', 'UTC'].filter(Boolean))];
    const now=new Date();
    const timezones=ids.flatMap(id=>{
      try {
        const formatter=new Intl.DateTimeFormat('en-US',{
          timeZone:id,
          timeZoneName:'longOffset'
        });
        const part=formatter.formatToParts(now).find(item=>item.type==='timeZoneName')?.value||'GMT';
        const match=part.match(/^(?:GMT|UTC)(?:([+-])(\d{1,2})(?::?(\d{2}))?)?$/);
        let offset=0;
        if(match?.[1]) {
          const sign=match[1]==='-'?-1:1;
          offset=sign*((Number(match[2]||0)*60+Number(match[3]||0))*60);
        } else if(!match&&id!=='UTC') {
          const parts=formatter.formatToParts(now);
          const values=Object.fromEntries(parts.map(item=>[item.type,item.value]));
          const y=Number(values.year),m=Number(values.month),d=Number(values.day);
          const h=Number(values.hour),min=Number(values.minute),sec=Number(values.second);
          if([y,m,d,h,min,sec].every(Number.isFinite)) {
            const localAsUtc=Date.UTC(y,m-1,d,h,min,sec);
            offset=Math.round((localAsUtc-Math.floor(now.getTime()/1000)*1000)/1000);
          }
        }
        return [{
          _:'timezone' as const,
          id,
          name:id.replace(/\//g,', ').replace(/_/g,' '),
          utc_offset:offset
        }];
      } catch {
        return [];
      }
    }).sort((a,b)=>a.id.localeCompare(b.id));

    return {_:'help.timezonesList',hash:0,timezones};
  }
}
