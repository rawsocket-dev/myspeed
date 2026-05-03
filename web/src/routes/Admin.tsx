import { useState } from 'react';
import { getToken, setToken, clearToken } from '../lib/admin';
import AdminLogin from '../components/admin/AdminLogin';
import AdminDashboard from '../components/admin/AdminDashboard';

export default function Admin() {
  const [token, setTokenState] = useState<string | null>(getToken());
  if (!token) {
    return (
      <AdminLogin
        onLogin={(t) => {
          setToken(t);
          setTokenState(t);
        }}
      />
    );
  }
  return (
    <AdminDashboard
      onLogout={() => {
        clearToken();
        setTokenState(null);
      }}
    />
  );
}
