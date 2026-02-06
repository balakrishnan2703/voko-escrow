
import React, { useState, useEffect, useRef } from 'react';
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import { 
  TransactionDetails, 
  UserRole, 
  EscrowStatus, 
  RepoFile,
  TransactionLog
} from './types';
import { parseGitHubUrl, fetchRepoFiles } from './services/githubService';
import { performDeepIntentAnalysis, generateMarkdownReport } from './services/geminiService';
import { processZipFile, packToZip } from './services/zipService';
import ResultsDisplay from './components/ResultsDisplay';

const DATABASE_KEY = 'voko_escrow_ledger_v12';

const App: React.FC = () => {
  const [role, setRole] = useState<UserRole>('seller');
  const [sourceType, setSourceType] = useState<'github' | 'zip'>('github');
  const [zipFiles, setZipFiles] = useState<RepoFile[] | null>(null);
  const [buyerSearch, setBuyerSearch] = useState('');
  const [transactions, setTransactions] = useState<TransactionDetails[]>([]);
  const [activeTxnId, setActiveTxnId] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isDownloadingZip, setIsDownloadingZip] = useState(false);
  const reportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const data = localStorage.getItem(DATABASE_KEY);
    if (data) {
      try {
        setTransactions(JSON.parse(data));
      } catch (e) {
        setTransactions([]);
      }
    }
  }, []);

  useEffect(() => {
    localStorage.setItem(DATABASE_KEY, JSON.stringify(transactions));
  }, [transactions]);

  const dbUpdate = (id: string, updates: Partial<TransactionDetails>, log?: { msg: string, type: TransactionLog['type'] }) => {
    setTransactions(prev => prev.map(t => {
      if (t.id === id) {
        const newLogs = log ? [...t.logs, { timestamp: new Date().toISOString(), message: log.msg, type: log.type }] : t.logs;
        return { ...t, ...updates, logs: newLogs };
      }
      return t;
    }));
  };

  const currentTxn = transactions.find(t => t.id === activeTxnId);

  const totalVolume = transactions.reduce((acc, t) => acc + Number(t.product.amount || 0), 0);
  const settledFunds = transactions.filter(t => t.status === 'FUNDS_RELEASED').reduce((acc, t) => acc + Number(t.product.amount || 0), 0);

  const handleDownloadPDF = async () => {
    if (!currentTxn || !reportRef.current) return;
    try {
      const element = reportRef.current;
      const canvas = await html2canvas(element, { scale: 2, useCORS: true, backgroundColor: '#ffffff' });
      const imgData = canvas.toDataURL('image/png');
      const pdf = new jsPDF('p', 'pt', 'a4');
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = (canvas.height * pdfWidth) / canvas.width;
      pdf.addImage(imgData, 'PNG', 0, 0, pdfWidth, pdfHeight);
      pdf.save(`VOKO_AUDIT_${currentTxn.id}.pdf`);
    } catch (error) {
      console.error("PDF Export failed", error);
    }
  };

  const handleDownloadSourceZip = async () => {
    if (!currentTxn) return;
    setIsDownloadingZip(true);
    try {
      let files: RepoFile[] = [];
      if (currentTxn.product.sourceType === 'github' && currentTxn.product.repoUrl) {
        const parsed = parseGitHubUrl(currentTxn.product.repoUrl);
        if (parsed) files = await fetchRepoFiles(parsed.owner, parsed.repo);
      } else {
        files = currentTxn.product.localFiles || [];
      }
      if (files.length === 0) throw new Error("Source files unavailable.");
      const zipBlob = await packToZip(files);
      const url = window.URL.createObjectURL(zipBlob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `SOURCE_${currentTxn.id}.zip`;
      link.click();
    } catch (e) {
      alert("Source fetch failed: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setIsDownloadingZip(false);
    }
  };

  const handleZipUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && file.name.endsWith('.zip')) {
      try {
        const files = await processZipFile(file);
        setZipFiles(files);
      } catch (error) {
        alert("ZIP Processing Failed.");
      }
    }
  };

  const createEscrow = (data: any) => {
    const id = 'VK-' + Math.random().toString(36).substring(2, 8).toUpperCase();
    const newTxn: TransactionDetails = {
      id,
      seller: { name: data.s_name || 'Anonymous', upi_id: data.s_upi || '00@upi', email: data.s_email || '' },
      buyer: { email: data.b_email || 'client@voko' },
      product: { 
        description: data.p_desc, 
        repoUrl: sourceType === 'github' ? data.p_url : undefined,
        localFiles: sourceType === 'zip' ? (zipFiles || []) : undefined,
        amount: data.p_amount || '0',
        sourceType
      },
      status: 'AWAITING_PAYMENT',
      timestamp: new Date().toISOString(),
      logs: [{ timestamp: new Date().toISOString(), message: "Escrow Contract Initialized.", type: 'info' }]
    };
    setTransactions([newTxn, ...transactions]);
    setActiveTxnId(id);
    setRole('buyer');
    setZipFiles(null);
  };

  const simulatePayment = (id: string) => {
    dbUpdate(id, { status: 'PAYMENT_RECEIVED' }, { msg: "Secure Deposit Confirmed. Funds Locked.", type: 'success' });
  };

  const startDeepForensicAnalysis = async (id: string) => {
    const t = transactions.find(x => x.id === id);
    if (!t) return;
    setIsProcessing(true);
    dbUpdate(id, { status: 'VERIFYING' }, { msg: "Initializing AI Forensic Verifier...", type: 'info' });
    
    try {
      let files: RepoFile[] = [];
      let repoName = t.product.sourceType === 'github' ? t.product.repoUrl || 'Remote' : 'Local Archive';

      if (t.product.sourceType === 'github' && t.product.repoUrl) {
        const parsed = parseGitHubUrl(t.product.repoUrl);
        if (!parsed) throw new Error("Invalid GitHub Identifier.");
        files = await fetchRepoFiles(parsed.owner, parsed.repo);
      } else {
        files = t.product.localFiles || [];
      }

      if (files.length === 0) throw new Error("No source nodes detected for analysis.");
      
      const results = await performDeepIntentAnalysis(files, t.product.description, repoName);
      const reportMd = await generateMarkdownReport(results);
      const finalStatus: EscrowStatus = results.score >= 70 ? 'APPROVED' : 'REJECTED';
      
      dbUpdate(id, {
        status: finalStatus,
        compliance_score: results.score,
        detailed_report: reportMd,
        analysis_payload: results
      }, { msg: `Verification Concluded. Integrity Score: ${results.score}%`, type: 'success' });
    } catch (e: any) {
      dbUpdate(id, { status: 'VERIFICATION_ERROR' }, { msg: e.message, type: 'error' });
    } finally {
      setIsProcessing(false);
    }
  };

  const releaseFunds = (id: string) => {
    dbUpdate(id, { status: 'FUNDS_RELEASED', payout_timestamp: new Date().toISOString() }, { msg: "Funds released to seller's UPI account.", type: 'success' });
  };

  // Helper for QR Code
  const getUPIQR = (txn: TransactionDetails) => {
    const upiUri = `upi://pay?pa=${txn.seller.upi_id}&pn=${encodeURIComponent(txn.seller.name)}&am=${txn.product.amount}&cu=INR&tn=${encodeURIComponent('Voko Escrow ' + txn.id)}`;
    return `https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=${encodeURIComponent(upiUri)}`;
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans selection:bg-blue-100 selection:text-blue-900">
      
      {/* Forensic Report Mockup for PDF */}
      <div className="fixed -left-[20000px] top-0 pointer-events-none">
        <div ref={reportRef} className="w-[800px] p-20 bg-white border-[1px] border-slate-200">
           <h1 className="text-4xl font-black italic tracking-tighter border-b-4 border-slate-900 pb-4 mb-4">VOKO FORENSIC AUDIT</h1>
           <div className="flex justify-between items-start mb-12">
              <p className="text-slate-400 font-bold uppercase tracking-widest text-xs">ID: {currentTxn?.id}</p>
              <p className="text-slate-400 font-bold uppercase tracking-widest text-xs">DATE: {new Date().toLocaleDateString()}</p>
           </div>
           <div className="bg-slate-900 text-white p-12 rounded-3xl text-center mb-10 shadow-2xl">
              <p className="text-[10px] font-black uppercase tracking-[0.6em] mb-4 opacity-50">Integrity Score</p>
              <p className="text-9xl font-black italic">{currentTxn?.compliance_score}%</p>
           </div>
           <div className="prose max-w-none font-serif text-lg leading-relaxed whitespace-pre-wrap">
              {currentTxn?.detailed_report}
           </div>
        </div>
      </div>

      <header className="bg-white/80 backdrop-blur-md border-b py-6 px-12 sticky top-0 z-[100] flex justify-between items-center shadow-sm">
        <div className="flex items-center space-x-4 cursor-pointer" onClick={() => setActiveTxnId(null)}>
          <div className="w-10 h-10 bg-slate-950 rounded-xl flex items-center justify-center rotate-3 hover:rotate-0 transition-transform">
             <div className="w-2.5 h-2.5 bg-blue-500 rounded-full animate-pulse"></div>
          </div>
          <div><h1 className="text-xl font-black italic tracking-tighter uppercase">Voko Escrow</h1></div>
        </div>
        <nav className="flex bg-slate-100 p-1.5 rounded-2xl">
          {(['seller', 'buyer', 'admin'] as const).map(r => (
            <button key={r} onClick={() => { setRole(r); setActiveTxnId(null); }} className={`px-8 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-[0.2em] transition-all ${role === r ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-500 hover:text-slate-900'}`}>
              {r === 'seller' ? 'Initiate' : r === 'buyer' ? 'Deposit' : 'Vault'}
            </button>
          ))}
        </nav>
      </header>

      <main className="max-w-6xl mx-auto p-12">
        {role === 'seller' && (
          <div className="max-w-xl mx-auto space-y-12 animate-in fade-in slide-in-from-bottom-8 duration-700">
            <div className="text-center">
               <h2 className="text-6xl font-black italic tracking-tighter">New Contract</h2>
               <p className="text-slate-400 font-bold mt-4 uppercase text-[10px] tracking-[0.4em] italic">Establish digital handshake</p>
            </div>

            <form onSubmit={(e: any) => { e.preventDefault(); createEscrow(Object.fromEntries(new FormData(e.target))); }} className="bg-white p-12 rounded-[3.5rem] shadow-2xl border border-slate-100 space-y-8">
                <div className="flex bg-slate-50 p-1.5 rounded-2xl w-fit mx-auto border">
                  <button type="button" onClick={() => setSourceType('github')} className={`px-10 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${sourceType === 'github' ? 'bg-white shadow text-blue-600' : 'text-slate-400'}`}>Remote GitHub</button>
                  <button type="button" onClick={() => setSourceType('zip')} className={`px-10 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${sourceType === 'zip' ? 'bg-white shadow text-blue-600' : 'text-slate-400'}`}>Local Archive</button>
                </div>

                <div className="grid grid-cols-2 gap-8">
                  <div className="space-y-3"><label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-4">Recipient Name</label><input required name="s_name" className="w-full bg-slate-50 border border-slate-200 rounded-2xl p-5 font-bold outline-none focus:ring-4 focus:ring-blue-50" /></div>
                  <div className="space-y-3"><label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-4">UPI VPA</label><input required name="s_upi" className="w-full bg-slate-50 border border-slate-200 rounded-2xl p-5 font-bold outline-none focus:ring-4 focus:ring-blue-50" placeholder="user@upi" /></div>
                </div>

                <div className="space-y-3"><label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-4">Audit Sum (INR)</label><input required name="p_amount" type="number" className="w-full bg-slate-50 border border-slate-200 rounded-3xl p-8 font-black text-4xl text-blue-600 outline-none focus:ring-4 focus:ring-blue-50" placeholder="0.00" /></div>

                {sourceType === 'github' ? (
                  <div className="space-y-3"><label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-4">Repository URL</label><input required name="p_url" className="w-full bg-slate-50 border border-slate-200 rounded-2xl p-6 font-bold outline-none focus:ring-4 focus:ring-blue-50" placeholder="https://github.com/..." /></div>
                ) : (
                  <div className="p-16 border-4 border-dashed border-slate-100 rounded-[3rem] text-center hover:bg-slate-50 transition-all relative group">
                     <input type="file" accept=".zip" onChange={handleZipUpload} className="absolute inset-0 opacity-0 cursor-pointer" id="zip-master" />
                     <p className="text-slate-400 font-black uppercase text-xs italic tracking-widest group-hover:text-blue-500">{zipFiles ? `${zipFiles.length} nodes loaded` : 'Click to Load Project ZIP'}</p>
                  </div>
                )}
                
                <div className="space-y-3"><label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-4">Verification Intent</label><textarea required name="p_desc" rows={3} className="w-full bg-slate-50 border border-slate-200 rounded-[2rem] p-8 font-bold text-lg outline-none resize-none focus:ring-4 focus:ring-blue-50" placeholder="Describe expected logic or requirements..." /></div>
                
                <div className="space-y-3"><label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-4">Payer Identifier (Email)</label><input required name="b_email" type="email" className="w-full bg-slate-50 border border-slate-200 rounded-2xl p-6 font-bold outline-none focus:ring-4 focus:ring-blue-50" placeholder="client@voko" /></div>

                <button className="w-full py-8 bg-slate-950 text-white rounded-[2.5rem] text-[10px] font-black uppercase tracking-[0.6em] shadow-2xl hover:bg-black transition-all active:scale-[0.98]">Seal Escrow Protocol</button>
            </form>
          </div>
        )}

        {role === 'buyer' && (
          <div className="space-y-12 animate-in fade-in duration-700">
            {activeTxnId ? (
              <div className="space-y-12">
                 <button onClick={() => setActiveTxnId(null)} className="text-[10px] font-black text-slate-400 uppercase tracking-widest italic hover:text-slate-950">← Dashboard</button>
                 
                 <div className="bg-white p-16 rounded-[4rem] shadow-2xl border border-slate-100 flex flex-col lg:flex-row gap-16 items-center">
                    <div className="flex-grow space-y-10">
                       <div>
                          <p className="text-[10px] font-black text-slate-300 uppercase tracking-[0.4em] mb-4">Contract Node: {currentTxn?.id}</p>
                          <h2 className="text-5xl font-black italic leading-tight text-slate-950">{currentTxn?.product.description.slice(0, 100)}...</h2>
                       </div>
                       <div className="flex flex-wrap gap-4">
                          <div className="px-8 py-3 bg-blue-50 text-blue-600 rounded-full text-xs font-black uppercase tracking-widest border border-blue-100">₹{currentTxn?.product.amount}</div>
                          <div className={`px-8 py-3 rounded-full text-xs font-black uppercase tracking-widest border ${
                            currentTxn?.status === 'APPROVED' ? 'bg-emerald-50 text-emerald-600 border-emerald-100' : 'bg-slate-100 text-slate-500 border-slate-200'
                          }`}>{currentTxn?.status.replace('_', ' ')}</div>
                       </div>
                    </div>
                    
                    <div className="shrink-0 w-full lg:w-96">
                       {currentTxn?.status === 'AWAITING_PAYMENT' ? (
                          <div className="bg-slate-50 p-10 rounded-[3rem] border border-slate-100 text-center space-y-8 shadow-inner">
                             <p className="text-[10px] font-black uppercase tracking-[0.5em] text-slate-400 italic">Scan to Secure Funds</p>
                             <div className="bg-white p-6 rounded-3xl inline-block shadow-lg border-4 border-white ring-1 ring-slate-100">
                                <img src={getUPIQR(currentTxn)} alt="UPI Payment QR" className="w-full h-auto" />
                             </div>
                             <div className="space-y-2">
                                <p className="text-xs font-black uppercase text-slate-600">{currentTxn.seller.upi_id}</p>
                                <p className="text-[9px] font-bold text-slate-400 italic">Funds will be held in secure escrow vault</p>
                             </div>
                             <button onClick={() => simulatePayment(currentTxn.id)} className="w-full py-5 bg-blue-600 text-white rounded-2xl text-[10px] font-black uppercase tracking-widest shadow-xl hover:bg-blue-500 transition-all">I Have Scanned & Paid</button>
                          </div>
                       ) : currentTxn?.status === 'PAYMENT_RECEIVED' ? (
                          <div className="bg-slate-950 p-10 rounded-[3rem] text-center space-y-8 shadow-2xl border-t-4 border-blue-500">
                             <div className="w-20 h-20 bg-blue-500/20 rounded-full flex items-center justify-center mx-auto">
                                <div className="w-4 h-4 bg-blue-500 rounded-full animate-ping"></div>
                             </div>
                             <p className="text-slate-300 font-bold text-sm italic">Deposit secured. Initialize deep forensic logic verification.</p>
                             <button onClick={() => startDeepForensicAnalysis(currentTxn.id)} className="w-full py-6 bg-white text-slate-950 rounded-2xl text-[10px] font-black uppercase tracking-widest hover:bg-slate-50 transition-all">Begin Forensic Scan</button>
                          </div>
                       ) : currentTxn?.status === 'VERIFYING' ? (
                          <div className="flex flex-col items-center py-12 space-y-8">
                             <div className="w-20 h-20 border-[8px] border-slate-100 border-t-blue-600 rounded-full animate-spin"></div>
                             <p className="text-[10px] font-black uppercase tracking-[0.8em] text-blue-600 italic">Mapping Codebase Logic...</p>
                          </div>
                       ) : currentTxn?.status === 'VERIFICATION_ERROR' ? (
                          <div className="bg-rose-50 p-10 rounded-[3rem] border border-rose-100 text-center space-y-6">
                             <p className="text-rose-600 font-black uppercase text-[10px] tracking-widest">Verification Node Error</p>
                             <p className="text-xs font-bold text-rose-400">{currentTxn.logs[currentTxn.logs.length-1].message}</p>
                             <button onClick={() => startDeepForensicAnalysis(currentTxn.id)} className="w-full py-4 bg-rose-600 text-white rounded-xl text-[10px] font-black uppercase tracking-widest">Retry Scan</button>
                          </div>
                       ) : (
                          <div className="text-center space-y-8">
                             <div className="space-y-2">
                                <p className="text-9xl font-black italic tracking-tighter text-slate-950 leading-none">{currentTxn?.compliance_score}%</p>
                                <p className="text-[9px] font-black uppercase text-emerald-500 tracking-[0.5em] italic">Forensic Integrity Score</p>
                             </div>
                             <div className="flex flex-col gap-3">
                                <button onClick={releaseFunds} className="w-full py-5 bg-slate-950 text-white rounded-2xl text-[10px] font-black uppercase tracking-widest shadow-xl hover:bg-black transition-all">Release Escrow Funds</button>
                                <div className="grid grid-cols-2 gap-3">
                                  <button onClick={handleDownloadPDF} className="py-4 bg-white border-2 border-slate-100 text-slate-500 rounded-2xl text-[9px] font-black uppercase tracking-widest hover:bg-slate-50">PDF Audit</button>
                                  <button onClick={handleDownloadSourceZip} className="py-4 bg-white border-2 border-slate-100 text-slate-500 rounded-2xl text-[9px] font-black uppercase tracking-widest hover:bg-slate-50">Source ZIP</button>
                                </div>
                             </div>
                          </div>
                       )}
                    </div>
                 </div>

                 {currentTxn?.analysis_payload && <ResultsDisplay results={currentTxn.analysis_payload} />}
              </div>
            ) : (
              <div className="space-y-12">
                 <div className="flex justify-between items-center">
                    <h2 className="text-5xl font-black italic tracking-tighter">My Ledger</h2>
                    <input value={buyerSearch} onChange={e => setBuyerSearch(e.target.value)} className="bg-white border border-slate-200 rounded-full px-10 py-4 font-bold text-xs shadow-xl outline-none italic min-w-[300px]" placeholder="Search ID or Terms..." />
                 </div>
                 <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
                    {transactions.filter(t => t.id.includes(buyerSearch) || t.buyer.email.includes(buyerSearch)).map(t => (
                      <div key={t.id} onClick={() => setActiveTxnId(t.id)} className="bg-white p-12 rounded-[3.5rem] border border-slate-50 shadow-2xl hover:-translate-y-3 transition-all cursor-pointer group">
                         <div className="flex justify-between items-start mb-6">
                            <p className="text-[9px] font-black text-slate-300 uppercase tracking-widest">{t.id}</p>
                            <div className="w-2 h-2 rounded-full bg-blue-500 opacity-0 group-hover:opacity-100 transition-opacity"></div>
                         </div>
                         <h3 className="text-2xl font-black italic mb-10 leading-tight group-hover:text-blue-600 transition-colors h-14 overflow-hidden">{t.product.description.slice(0, 50)}...</h3>
                         <div className="flex justify-between items-center pt-8 border-t border-slate-50">
                            <span className="text-3xl font-black text-slate-950 italic">₹{t.product.amount}</span>
                            <span className="text-[9px] font-black uppercase px-4 py-2 bg-slate-50 border rounded-xl text-slate-500">{t.status.replace('_', ' ')}</span>
                         </div>
                      </div>
                    ))}
                 </div>
              </div>
            )}
          </div>
        )}

        {role === 'admin' && (
          <div className="space-y-12 animate-in fade-in duration-700">
             <div className="grid grid-cols-3 gap-10">
                <div className="bg-white p-12 rounded-[3.5rem] shadow-2xl border border-slate-100 text-center relative overflow-hidden group">
                  <div className="absolute top-0 right-0 w-24 h-24 bg-blue-50 rounded-full -mr-12 -mt-12 group-hover:scale-150 transition-transform duration-700"></div>
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-4">Escrow Volume</p>
                  <p className="text-5xl font-black italic relative z-10">₹{totalVolume.toLocaleString()}</p>
                </div>
                <div className="bg-white p-12 rounded-[3.5rem] shadow-2xl border border-slate-100 text-center group">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-4">Settled Funds</p>
                  <p className="text-5xl font-black italic text-emerald-500">₹{settledFunds.toLocaleString()}</p>
                </div>
                <div className="bg-slate-950 p-12 rounded-[3.5rem] shadow-2xl text-center text-white border-t-4 border-blue-500">
                  <p className="text-[10px] font-black text-slate-600 uppercase tracking-widest mb-4">Active Hands</p>
                  <p className="text-5xl font-black italic text-blue-500">{transactions.filter(t => t.status === 'VERIFYING').length}</p>
                </div>
             </div>
             
             <div className="bg-white rounded-[4rem] border border-slate-100 shadow-2xl overflow-hidden">
                <table className="w-full text-left">
                  <thead className="bg-slate-50 border-b text-[10px] font-black uppercase tracking-[0.4em] text-slate-400"><tr><th className="px-12 py-10">Audit ID</th><th className="px-12 py-10">Amount</th><th className="px-12 py-10">Compliance</th><th className="px-12 py-10 text-right">Integrity Status</th></tr></thead>
                  <tbody className="divide-y text-slate-600 font-bold">{transactions.map(t => (
                    <tr key={t.id} className="hover:bg-slate-50 transition-colors">
                      <td className="px-12 py-10 font-black italic text-xl text-slate-950">{t.id}</td>
                      <td className="px-12 py-10 text-blue-600">₹{t.product.amount}</td>
                      <td className="px-12 py-10 italic text-2xl font-black">{t.compliance_score || '--'}%</td>
                      <td className="px-12 py-10 text-right text-[10px] font-black uppercase text-slate-400 tracking-widest">{t.status}</td>
                    </tr>
                  ))}</tbody>
                </table>
             </div>
          </div>
        )}
      </main>

      {isProcessing && (
        <div className="fixed inset-0 bg-slate-950/98 z-[200] flex flex-col items-center justify-center p-12 text-center text-white backdrop-blur-sm">
          <div className="w-20 h-20 border-[8px] border-white/5 border-t-blue-500 rounded-full animate-spin mb-10 shadow-[0_0_50px_rgba(59,130,246,0.3)]"></div>
          <h2 className="text-5xl font-black italic tracking-tighter mb-4 uppercase">Gemini Forensic Node</h2>
          <p className="text-slate-500 font-bold uppercase text-[10px] tracking-[0.8em] animate-pulse italic">Synthesizing Codebase Integrity Model...</p>
        </div>
      )}
    </div>
  );
};

export default App;
