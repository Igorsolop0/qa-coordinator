import { useState } from 'react';
import { useSession } from '../session';
import { useInvitations } from './useInvitations';
import { parseAddresses, tooMany } from './limits';

export function InvitationsPage() {
  const { role } = useSession();
  const { pending, isLoading, isError, send, cancel } = useInvitations();
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  if (role !== 'admin') return <p role="alert">You cannot invite people</p>;

  async function submit() {
    const addresses = parseAddresses(text);
    if (tooMany(addresses)) return setError('Too many addresses');
    const result = await send(addresses);
    if (result.ok) {
      setText('');
      setError('');
    } else {
      setError(result.code === 'ALREADY_MEMBER' ? 'This person is already in the workspace' : 'Something went wrong');
    }
  }

  return (
    <main>
      <h1>Invitations</h1>
      <label>
        Email addresses
        <input value={text} onChange={(event) => setText(event.target.value)} />
      </label>
      <button onClick={submit}>Send invitations</button>
      {error && <p role="alert">{error}</p>}
      <h2 id="pending">Pending</h2>
      {isLoading && <p role="status">Loading</p>}
      {isError && <p role="alert">Could not load invitations</p>}
      {!isLoading && !isError && pending.length === 0 && <p>No pending invitations</p>}
      <ul aria-labelledby="pending">
        {pending.map((item) => (
          <li key={item.id}>
            {item.email}, expires {item.expiresOn}
            <button onClick={() => cancel(item.id)}>Cancel {item.email}</button>
          </li>
        ))}
      </ul>
    </main>
  );
}
