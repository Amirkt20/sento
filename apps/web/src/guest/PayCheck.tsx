import { useEffect, useRef, useState } from 'react';
import { AppFrame, Button } from '../ui/kit.tsx';
import { CardForm, type CardHandle } from './CardForm.tsx';

export function PayCheck() {
  const card = useRef<CardHandle>(null);
  const [said, say] = useState('');
  useEffect(() => {
    const add = (x: string) => say((old) => `${old} | ${x}`);
    (window as unknown as { payCheck: (x: string) => void }).payCheck = add;
    document.addEventListener('securitypolicyviolation', (e) => add(`csp ${e.violatedDirective} ${e.blockedURI}`));
    window.addEventListener('error', (e) => add(`error ${e.message}`));
  }, []);
  return (
    <AppFrame className="guest main" mode={location.search.includes('night') ? 'night' : 'day'}><main><div className="scroller"><div className="screen checkout"><h1>Rook &amp; Rund</h1><h2>How would you like to pay?</h2>
      <CardForm ref={card} amount={3000} currency="EUR" guest={{ name: 'Noor de Vries', email: 'delivered@resend.dev' }} returnUrl={`${location.origin}/pay-check`} />
      <div className="checkout-pay"><Button wide icon="card" onClick={() => void card.current?.token().then((x) => say(x ? `token ${x.slice(0, 7)}` : 'not complete'), (e: Error) => say(e.message))}>Pay €30</Button><p className="fine">{said}</p></div></div></div></main></AppFrame>
  );
}
