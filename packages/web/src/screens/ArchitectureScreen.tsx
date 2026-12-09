import { useParams } from 'react-router';

export function ArchitectureScreen() {
  const { projectId = '' } = useParams();
  return <p>Architecture: {projectId}</p>;
}
