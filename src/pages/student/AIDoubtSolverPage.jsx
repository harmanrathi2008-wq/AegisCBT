import React, { useState, useEffect } from 'react';
import { useParams, useSearchParams, useNavigate } from 'react-router-dom';
import HRTAChat from '../../components/HRTAChat/HRTAChat';
import { apiClient } from '../../lib/api';

export default function AIDoubtSolverPage() {
  const { batchId: paramBatchId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const queryBatchId = searchParams.get('batchId');
  const effectiveBatchId = paramBatchId || queryBatchId || localStorage.getItem('hrta_active_batch_id') || '';

  const [batchInfo, setBatchInfo] = useState(null);
  const [loadingBatch, setLoadingBatch] = useState(!!effectiveBatchId);

  useEffect(() => {
    if (effectiveBatchId) {
      localStorage.setItem('hrta_active_batch_id', effectiveBatchId);
      
      // Fetch batch metadata for header
      let isMounted = true;
      apiClient(`/api/batches/${effectiveBatchId}`)
        .then(async (res) => {
          if (res.ok) {
            const data = await res.json();
            if (isMounted && data?.batch) {
              setBatchInfo(data.batch);
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          if (isMounted) setLoadingBatch(false);
        });

      return () => {
        isMounted = false;
      };
    } else {
      setLoadingBatch(false);
    }
  }, [effectiveBatchId]);

  const handleExit = () => {
    if (effectiveBatchId) {
      navigate(`/student/batch/${effectiveBatchId}`);
    } else {
      navigate('/student/dashboard');
    }
  };

  return (
    <div data-aegis-screen=""
      className="aegis-student-chat-shell aegis-student-ai-page h-screen w-full overflow-hidden bg-[#0C0D10] flex flex-col relative"
      role="region"
      aria-label={batchInfo?.title ? `${batchInfo.title} AI doubt solver` : 'AI doubt solver workspace'}
    >
      <HRTAChat
        batchId={effectiveBatchId}
        batchName={batchInfo?.title || ''}
        onExit={handleExit}
      />
    </div>
  );
}
