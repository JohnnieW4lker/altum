import { useParams } from 'react-router';
import { parseBranch } from '../routes';

export function GraphScreen() {
  const { projectId = '', branch = '' } = useParams();
  return <p>Graph: {projectId} / {parseBranch(branch)}</p>;
}
