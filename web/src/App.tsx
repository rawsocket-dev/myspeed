import { Routes, Route } from 'react-router-dom';
import Home from './routes/Home';
import Result from './routes/Result';
import Admin from './routes/Admin';

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/r/:publicId" element={<Result />} />
      <Route path="/admin" element={<Admin />} />
    </Routes>
  );
}
