import { request } from '../lib/http';

export const fetchCoupons = () => request('GET', '/coupons');
export const deleteCoupon = (id) => request('DELETE', `/coupons/${id}`);
