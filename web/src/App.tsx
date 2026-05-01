import { Routes, Route } from 'react-router-dom';
import Home from './routes/Home';
import Result from './routes/Result';

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/r/:publicId" element={<Result />} />
    </Routes>
  );
}
