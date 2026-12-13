import Link from "next/link";
import { QuickEvaluate } from "@/components/quick-evaluate";

export const dynamic = "force-dynamic";

const steps = [
  { href: "/cv", title: "1. Carregar currículo original", detail: "Importe PDF, Word ou texto pelo editor original. Revise os fatos antes de salvar." },
  { href: "/config", title: "2. Configurar a IA e o perfil", detail: "Selecione um agente disponível na máquina e ajuste o idioma e as regras do mercado brasileiro." },
  { href: "/portals", title: "3. Configurar e verificar fontes ATS", detail: "Utilize os provedores originais, incluindo Gupy e InHire. Confira os portais antes de pesquisar." },
  { href: "/explore", title: "4. Pesquisar oportunidades", detail: "Pesquise nas fontes configuradas e filtre as vagas conforme seu perfil." },
  { href: "/pipeline", title: "5. Avaliar, validar e preparar currículo", detail: "Abra a vaga avaliada e use o botão de geração de PDF e o estúdio de currículo originais. Revise requisitos, evidência, palavras-chave e lacunas." },
  { href: "/analytics", title: "6. Acompanhar resultados", detail: "Consulte o funil, histórico e indicadores do mesmo tracker utilizado pelo motor." },
  { href: "/scheduled-scans", title: "7. Configurar pesquisas recorrentes", detail: "O agendador original usa um worker local. Não confunda com a automação do ChatGPT." },
  { href: "/output", title: "8. Consultar documentos gerados", detail: "Acesse as preparações e documentos produzidos pelo motor." },
];

export default function BrasilPage() {
  return <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
    <h1 className="text-3xl font-semibold">Career Ops Brasil</h1>
    <p className="mt-3 text-muted">Central de trabalho com o motor original. Os dados, relatórios, currículos e candidaturas permanecem no mesmo diretório privado.</p>
    <p className="mt-3 rounded-lg border border-border p-3 text-sm">Use esta interface em uma instalação local autorizada. Não exponha o servidor sem autenticação. Nenhuma candidatura é enviada automaticamente. A avaliação usa o agente de IA configurado e pode consumir créditos.</p>
    <section className="mt-6 rounded-xl border border-border p-4">
      <h2 className="text-xl font-semibold">Avaliar vaga específica</h2>
      <p className="mt-2 text-sm text-muted">Insira o link oficial. Se a descrição estiver bloqueada, registre o texto obtido legitimamente no formulário de captura e avalie pelo pipeline. Bloqueio não significa encerramento.</p>
      <QuickEvaluate />
    </section>
    <div className="mt-6 grid gap-3 sm:grid-cols-2">
      {steps.map(step => <Link key={step.href} href={step.href} className="rounded-xl border border-border p-4 hover:bg-surface-hover"><h2 className="font-semibold">{step.title}</h2><p className="mt-2 text-sm text-muted">{step.detail}</p></Link>)}
    </div>
    <p className="mt-6 text-sm text-muted">A pontuação de aderência é uma estimativa do Career Ops, não uma nota interna da ATS. Nunca acrescente experiência, formação ou resultados sem evidência no currículo original.</p>
  </div>;
}
