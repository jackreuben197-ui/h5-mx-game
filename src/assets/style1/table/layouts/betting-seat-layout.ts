import type {TableLayout,SeatPlacement} from '../../../../ui/TableLayout.js';
import type {TableSnapshot} from '../../../../core/types.js';
import {betEdges,betHalfHeight,profileBalanceBottom,legacyBalanceBottom} from './seat-bet-layout.js';
/** Per-display-seat corrections exclusively for the two new portrait betting layouts. */
export function adjustBettingSeats(layout:TableLayout,seats:Map<number,SeatPlacement>,state:TableSnapshot,boardBottom:number,u:number,quickTop:number):void{
  const others=[...seats].filter(([id])=>id!==state.mySeat);
  const side=others.filter(([,p])=>p.x<layout.width*.2||p.x>layout.width*.8);
  const bottomY=Math.max(...side.map(([,p])=>p.y));
  for(const [id,p]of side){
    const right=p.x>layout.width/2,dir=right?-1:1,local=u/(p.scale*layout.unit);
    const profileLocal=199/(layout.id==='classic'?60:layout.id==='balanced'?60.13:48);
    const infoTop=layout.id==='original'?63.45:layout.id==='classic'?30.25*profileLocal:layout.id==='balanced'?35*profileLocal:29*profileLocal;
    const infoBottom=layout.id==='original'?legacyBalanceBottom:profileBalanceBottom(layout.id,profileLocal);
    const lower=Math.abs(p.y-bottomY)<2*local*p.scale;
    const middle=!lower&&p.y>Math.min(...side.map(([,s])=>s.y))+10*local*p.scale;
    const face=state.players.find(v=>v.seat===id)?.cards.some(v=>v>0);
    if(!face){
      const width=(layout.id==='original'?18:16.2)*local,height=(layout.id==='original'?25:23.7)*local;
      const count=Math.max(2,state.players.find(v=>v.seat===id)?.cards.length??2),pitch=width*.44;
      const groupWidth=width+(count-1)*pitch;
      p.styles={...p.styles,'--mx-new-back-x':`${right?-99.5:99.5-groupWidth}px`,
        '--mx-new-back-y':`${infoTop-height-local}px`,'--mx-new-back-width':`${width}px`,
        '--mx-new-back-height':`${height}px`,'--mx-new-back-pitch':`${pitch}px`};
    }
    p.betAnchor=right?'right':'left';p.betIconX=right?133:-25;
    const extent=right?betEdges(p)[1]:-betEdges(p)[0];
    p.betX=dir*(199/2+extent+5*local);
    p.betY=layout.id==='original'?-199/2-betHalfHeight-5*local:0;
    if((layout.id==='balanced'||layout.id==='oval')&&middle){
      // Both middle seats clear the entire five-card footprint by six design pixels.
      p.betY=(boardBottom-p.y)/p.scale+betHalfHeight+6*local;
    }
    if(lower&&layout.id!=='classic')p.betY=Math.min(p.betY,(quickTop-6*u/layout.unit-p.y)/p.scale-betHalfHeight);
    p.dealerX=0;p.dealerY=infoBottom+44+3*local;
  }
}
