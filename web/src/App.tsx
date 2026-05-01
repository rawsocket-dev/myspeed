import { Routes, Route } from 'react-router-dom';

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<div className="p-6">Home (placeholder)</div>} />
      <Route path="/r/:publicId" element={<div className="p-6">Result (placeholder)</div>} />
    </Routes>
  );
}
