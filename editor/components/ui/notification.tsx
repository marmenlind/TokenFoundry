import { useState } from 'react';
import { Snackbar } from '@token-catalog/forge-react';

/** Dismissal does not clear the connection or operation state that produced the message. */
interface NotificationProps { message: string; onDismiss?: (() => void) | undefined }

export function Notification({ message, onDismiss }: NotificationProps) {
  return message ? <Message key={message} message={message} onDismiss={onDismiss} /> : null;
}

function Message({ message, onDismiss }: NotificationProps) {
  const [open, setOpen] = useState(true);
  return <Snackbar open={open} message={message} duration={onDismiss ? 6000 : 0} onOpenChange={shown => { setOpen(shown); if (!shown) onDismiss?.(); }} />;
}
