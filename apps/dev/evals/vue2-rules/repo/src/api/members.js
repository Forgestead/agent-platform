import { request } from '../lib/http';

export const fetchMembers = () => request('GET', '/members');
export const blockMember = (id) => request('POST', `/members/${id}/block`);
