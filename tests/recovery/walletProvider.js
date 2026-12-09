// In-memory test transport. The integration worker never calls a payment network.
const orders = new Map(), payments = new Map(), refunds = new Map();
export async function fakeWalletProvider(url,options) {
  const path=new URL(url).pathname.replace(/^\/v1\//,'');
  const body=options.body?JSON.parse(options.body):null;
  if(path==='orders'&&body){
    const id='order_'+String(orders.size+1);
    const order={id,...body};orders.set(id,order);
    return Response.json(order);
  }
  if(path.startsWith('orders/')){
    const [,id,detail]=path.split('/');
    if(detail==='payments')return Response.json({items:[...payments.values()].filter(p=>p.order_id===id)});
    return orders.has(id)?Response.json(orders.get(id)):new Response(null,{status:404});
  }
  if(path.startsWith('payments/')){
    const [,id,detail]=path.split('/');
    if(detail==='refund'){
      const key=options.headers['X-Refund-Idempotency'];
      if(!key)return new Response(null,{status:400});
      const refund={id:'rfnd_'+id.slice(4),payment_id:id,amount:body.amount,status:'processed'};
      refunds.set(refund.id,refund);
      return Response.json(refund);
    }
    const [,n,state]=/^pay_(\d+)(captured|failed|authorized|wrong)$/.exec(id)||[];
    const order=orders.get('order_'+n);
    if(!order)return new Response(null,{status:404});
    const current={id,order_id:order.id,currency:'INR',amount:order.amount+(state==='wrong'?1:0),
      status:state==='wrong'?'captured':state,amount_refunded:0};
    payments.set(id,current);
    return Response.json(current);
  }
  if(path.startsWith('refunds/')){
    const result=refunds.get(path.split('/')[1]);
    return result?Response.json(result):new Response(null,{status:404});
  }
  throw Error('Unsupported provider fixture path');
}
