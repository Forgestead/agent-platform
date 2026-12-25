import { request } from '../lib/http';

export const deleteNotice = (id) => request('DELETE', `/notices/${id}`);
