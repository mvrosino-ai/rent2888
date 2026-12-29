"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useState, useTransition } from "react";
import { fmt, mesLabel } from "@/lib/format";
import { aplicarGuardado, asuntoDe, deudaDe, estadoDe, parseMonto, type Guardado, type PagoRow, type PagosData } from "@/lib/pagos";
import {
  addTransferenciaAction,
  cerrarMesAction,
  deleteTransferenciaAction,
  importarAction,
  pagarRestoAction,
  previewCierreAction,
  reabrirMesAction,
  saveContactoAction,
  setAnotacionesAction,
  setMarcaAction,
  setMontoAction,
  type Preview,
  type Res,
} from "./actions";
import { DescargarPdfs } from "./DescargarPdfs";

type Filtro = "todos" | "falta" | "pagado" | "sincorreo" | "usd" | "ars";
type Run = (fn: () => Promise<Res<{ guardado: Guardado }>>, luego?: () => void) => void;

const btn =
  "text-[12px] font-semibold px-3 py-1.5 rounded-md border border-line bg-card text-ink2 hover:bg-bg transition disabled:opacity-50";
const btnPri =
  "text-[13px] font-semibold px-4 py-2 rounded-lg bg-navy text-white hover:opacity-85 transition disabled:opacity-50";
const inp =
  "px-2.5 py-1.5 border border-line rounded-md text-[13px] bg-bg focus:outline-none focus:border-brand-gold";

const hoy = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
const fechaCorta = (f: string | null) => (f ? f.split("-").reverse().slice(0, 2).join("/") : "");
const suma = (rows: PagoRow[], mon: string, f: (r: PagoRow) => number) =>
  rows.filter((r) => r.moneda === mon).reduce((s, r) => s + f(r), 0);

export function PagosClient({
  data: inicial,
  periodos,
}: {
  data: PagosData;
  periodos: { value: string; label: string }[];
}) {
  const [data, setData] = useState(inicial);
  const { per, rows, cerradoAt, cerradoPor } = data;
  const router = useRouter();
  const [navegando, navegar] = useTransition();
  const [guardando, setGuardando] = useState(false);
  const pending = navegando || guardando;
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const [busca, setBusca] = useState("");
  const [abierto, setAbierto] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [cambio, setCambio] = useState(false);

  // Un solo guardado a la vez. Estado propio (no useTransition) para que el
  // botón siempre se libere al terminar, también si falla la conexión.
  const start = async (fn: () => Promise<void>) => {
    setGuardando(true);
    try {
      await fn();
    } catch {
      setError("No se pudo conectar. Fijate si el cambio quedó guardado y probá de nuevo.");
    } finally {
      setGuardando(false);
    }
  };

  const run: Run = (fn, luego) =>
    start(async () => {
      setError(null);
      const r = await fn();
      if (r.ok) {
        setData((d) => aplicarGuardado(d, r.guardado));
        luego?.();
      } else setError(r.error);
    });

  const pedirCierre = () =>
    start(async () => {
      setError(null);
      setCambio(false);
      const r = await previewCierreAction(per);
      if (r.ok) setPreview(r.preview);
      else setError(r.error);
    });

  const confirmarCierre = () =>
    start(async () => {
      if (!preview) return;
      const r = await cerrarMesAction(per, preview.completar);
      if (!r.ok) {
        setPreview(null);
        setError(r.error);
      } else if ("cambio" in r) {
        setPreview(r.cambio);
        setCambio(true);
      } else {
        setData(r.data);
        setPreview(null);
        setAviso(`Listo: ${mesLabel(per)} quedó cerrado con los montos completos.`);
      }
    });

  const importar = (file: File) =>
    start(async () => {
      setError(null);
      const r = await importarAction(per, await file.text());
      if (!r.ok) return setError(r.error);
      setData(r.data);
      setAviso(
        `Importado: ${r.filas} registros y ${r.contactos} contactos.` +
          (r.sinMatch.length ? ` Propietarios activos sin mail cargado: ${r.sinMatch.join(", ")}.` : "")
      );
    });

  const q = busca.trim().toLowerCase();
  const visibles = rows.filter((r) => {
    const e = estadoDe(r);
    if (filtro === "falta" && e !== "pendiente" && e !== "parcial") return false;
    if (filtro === "pagado" && e !== "pagado") return false;
    if (filtro === "sincorreo" && r.correo) return false;
    if (filtro === "usd" && r.moneda !== "u$") return false;
    if (filtro === "ars" && r.moneda !== "$") return false;
    return !q || `${r.propietario} ${r.deptos.join(" ")}`.toLowerCase().includes(q);
  });

  const aTransf = (r: PagoRow) => Math.max(0, r.monto ?? (cerradoAt ? 0 : r.netoActual) ?? 0);
  const falta = (r: PagoRow) => Math.max(0, deudaDe(r) ?? 0);

  return (
    <main className="max-w-[1180px] mx-auto p-3 sm:p-7 flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label="Período"
          className={`${inp} bg-card py-2 min-w-[180px]`}
          value={per}
          disabled={pending}
          onChange={(e) => navegar(() => router.push(`/admin/pagos?per=${encodeURIComponent(e.target.value)}`))}
        >
          {periodos.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
        <span
          className={`text-[12px] font-semibold px-2.5 py-1 rounded-full ${
            cerradoAt ? "bg-brand-green-bg text-brand-green" : "bg-brand-gold-bg text-[#8a6d1f]"
          }`}
        >
          {cerradoAt
            ? cerradoPor === "Importado del sheet"
              ? "Cerrado · importado del sheet"
              : `Cerrado el ${cerradoAt} por ${cerradoPor}`
            : "Mes abierto"}
        </span>
        <div className="flex-1" />
        <Link href={`/admin/mails?per=${encodeURIComponent(per)}`} className={btn}>
          Ver mails del mes
        </Link>
        <DescargarPdfs
          per={per}
          rows={rows}
          cerrado={!!cerradoAt}
          disabled={pending}
          className={btn}
          onGuardado={(g) => setData((d) => aplicarGuardado(d, g))}
          onAviso={setAviso}
          onError={setError}
        />
        {cerradoAt ? (
          <>
            <button
              className={btn}
              disabled={pending}
              onClick={() => run(() => reabrirMesAction(per))}
              title="Vuelve a dejar el mes abierto. No borra montos ni transferencias."
            >
              Reabrir mes
            </button>
            {cerradoPor !== "Importado del sheet" && (
              <button className={btn} disabled={pending} onClick={pedirCierre}>
                Actualizar montos
              </button>
            )}
          </>
        ) : (
          <button className={btnPri} disabled={pending} onClick={pedirCierre}>
            Cerrar mes y completar montos
          </button>
        )}
      </div>

      {error && (
        <div role="alert" className="px-4 py-2.5 rounded-lg text-[13px] text-brand-red bg-brand-red-bg">
          {error}
        </div>
      )}
      {aviso && (
        <div role="status" className="px-4 py-2.5 rounded-lg text-[13px] text-brand-green bg-brand-green-bg">
          {aviso}
        </div>
      )}

      {data.inactivosConMovimientos.length > 0 && (
        <div className="px-4 py-2.5 rounded-lg text-[13px] bg-brand-gold-bg">
          Tienen movimientos en {mesLabel(per)} pero figuran Inactivos en la planilla, así que no se
          liquidan: <strong>{data.inactivosConMovimientos.join(", ")}</strong>. Si hay que pagarles,
          ponelos en Activo hasta cerrar el mes.
        </div>
      )}

      <div className="grid sm:grid-cols-2 gap-3">
        {(["$", "u$"] as const).map((m) => (
          <div key={m} className="bg-card border border-line rounded-xl px-5 py-3.5 flex flex-wrap gap-x-8 gap-y-2">
            <Total label={`A transferir en ${m === "$" ? "pesos" : "dólares"}${cerradoAt ? "" : " (según el informe de hoy)"}`} v={fmt(suma(rows, m, aTransf), m)} />
            {cerradoAt && <Total label="Falta transferir" v={fmt(suma(rows, m, falta), m)} />}
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar propietario o depto…"
          aria-label="Buscar propietario o depto"
          className={`${inp} bg-card w-full sm:w-60`}
        />
        {(
          [
            ["todos", "Todos"],
            ["falta", "Falta transferir"],
            ["pagado", "Pagados"],
            ["sincorreo", "Sin correo"],
            ["usd", "USD"],
            ["ars", "Pesos"],
          ] as [Filtro, string][]
        ).map(([f, label]) => (
          <button
            key={f}
            aria-pressed={filtro === f}
            onClick={() => setFiltro(f)}
            className={`text-[12px] px-3 py-1.5 rounded-full border transition ${
              filtro === f ? "bg-navy text-white border-navy" : "bg-card text-ink2 border-line hover:bg-bg"
            }`}
          >
            {label}
          </button>
        ))}
        <span className="text-[12px] text-ink2 ml-auto">{visibles.length} propietarios</span>
      </div>

      <div className="bg-card border border-line rounded-xl overflow-x-auto">
        <table className="w-full min-w-[860px] text-[13px]">
          <thead>
            <tr className="text-left text-[11px] text-ink2 border-b border-line">
              <th className="px-4 py-2.5 font-semibold">Propietario</th>
              <th className="px-2 py-2.5 font-semibold text-center">PDF</th>
              <th className="px-2 py-2.5 font-semibold text-center">Correo</th>
              <th className="px-3 py-2.5 font-semibold text-right">A transferir</th>
              <th className="px-3 py-2.5 font-semibold text-right">Transferido</th>
              <th className="px-3 py-2.5 font-semibold">Estado</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {visibles.map((r) => (
              <Fila
                key={r.propietario}
                r={r}
                per={per}
                cerrado={!!cerradoAt}
                abierto={abierto === r.propietario}
                onToggle={() => setAbierto(abierto === r.propietario ? null : r.propietario)}
                pending={pending}
                run={run}
              />
            ))}
          </tbody>
        </table>
        {visibles.length === 0 && (
          <div className="p-10 text-center text-ink2 text-[13px]">No hay propietarios con ese filtro.</div>
        )}
      </div>

      {data.activosSinMovimientos.length > 0 && (
        <p className="text-[12px] text-ink2">
          Activos sin movimientos en {mesLabel(per)} (no se listan): {data.activosSinMovimientos.join(", ")}.
        </p>
      )}

      <details className="bg-card border border-line rounded-xl px-5 py-3 text-[13px]" open={!inicial.hayContactos}>
        <summary className="font-semibold cursor-pointer">Traer lo del sheet &quot;Liquidaciones Mery&quot;</summary>
        <label className="flex flex-col gap-2 pt-2">
          <span className="text-ink2">
            Elegí el archivo historial-liquidaciones.json: carga los meses
            anteriores, los mails y los saludos. No pisa nada de lo que ya esté cargado acá.
          </span>
          <input
            type="file"
            accept=".json,application/json"
            disabled={pending}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) importar(f);
              e.target.value = "";
            }}
          />
        </label>
      </details>

      {preview && (
        <ModalCierre
          per={per}
          p={preview}
          cambio={cambio}
          pending={pending}
          onClose={() => setPreview(null)}
          onOk={confirmarCierre}
        />
      )}
    </main>
  );
}

function Total({ label, v }: { label: string; v: string }) {
  return (
    <div>
      <div className="text-[12px] text-ink2">{label}</div>
      <div className="text-[20px] font-semibold tabular-nums">{v}</div>
    </div>
  );
}

function EstadoTag({ r }: { r: PagoRow }) {
  const e = estadoDe(r);
  const d = deudaDe(r) ?? 0;
  const [txt, cls] =
    e === "sin_monto"
      ? ["Sin cerrar", "bg-line text-ink2"]
      : e === "nada"
        ? ["Nada a transferir", "bg-line text-ink2"]
        : e === "pendiente"
          ? ["Pendiente", "bg-brand-gold-bg text-[#8a6d1f]"]
          : e === "parcial"
            ? [`Faltan ${fmt(d, r.moneda)}`, "bg-brand-red-bg text-brand-red"]
            : [
                d < 0 ? `Pagado · ${fmt(-d, r.moneda)} de más` : "Pagado",
                "bg-brand-green-bg text-brand-green",
              ];
  return <span className={`text-[12px] font-semibold px-2 py-0.5 rounded whitespace-nowrap ${cls}`}>{txt}</span>;
}

function Fila({
  r,
  per,
  cerrado,
  abierto,
  onToggle,
  pending,
  run,
}: {
  r: PagoRow;
  per: string;
  cerrado: boolean;
  abierto: boolean;
  onToggle: () => void;
  pending: boolean;
  run: Run;
}) {
  const base = { periodo: per, propietario: r.propietario, moneda: r.moneda, deptos: r.deptos };
  const transferido = r.transferencias.reduce((s, t) => s + t.monto, 0);
  const deuda = deudaDe(r) ?? 0;
  const difiere = r.monto != null && r.netoActual != null && r.monto !== r.netoActual;

  return (
    <Fragment>
      <tr className={`border-b border-line/70 ${abierto ? "bg-bg" : ""}`}>
        <td className="px-4 py-2.5">
          <Link
            href={`/admin?moneda=${encodeURIComponent(r.moneda)}&prop=${encodeURIComponent(r.propietario)}&per=${encodeURIComponent(per)}&v=1`}
            className="font-semibold hover:underline"
            title="Abrir el informe"
          >
            {r.propietario}
          </Link>
          <div className="text-[12px] text-ink2 max-w-[280px] truncate" title={r.deptos.join(", ")}>
            {r.deptos.join(", ")}
          </div>
        </td>
        {(["pdf", "correo"] as const).map((c) => (
          <td key={c} className="px-2 py-2.5 text-center">
            <input
              type="checkbox"
              className="h-4 w-4 accent-[#166534] cursor-pointer"
              aria-label={`${c === "pdf" ? "PDF generado" : "Correo enviado"}: ${r.propietario}`}
              checked={r[c]}
              disabled={pending}
              onChange={(e) => {
                const v = e.target.checked;
                run(() => setMarcaAction(base, c, v));
              }}
            />
          </td>
        ))}
        <td className="px-3 py-2.5 text-right tabular-nums">
          {r.monto != null ? (
            <span className="font-semibold">{fmt(r.monto, r.moneda)}</span>
          ) : (
            <span className="text-ink2" title="Lo que da el informe hoy. Se guarda al cerrar el mes.">
              {r.netoActual != null ? `≈ ${fmt(r.netoActual, r.moneda)}` : "—"}
            </span>
          )}
          {difiere && (
            <div className="text-[12px] text-[#8a6d1f]">El informe da {fmt(r.netoActual, r.monedaActual)}</div>
          )}
        </td>
        <td className="px-3 py-2.5 text-right tabular-nums">
          {r.transferencias.length ? fmt(transferido, r.moneda) : "—"}
        </td>
        <td className="px-3 py-2.5">
          <EstadoTag r={r} />
        </td>
        <td className="px-4 py-2.5 text-right whitespace-nowrap">
          {cerrado && deuda > 0 && (
            <button
              className={`${btn} mr-1.5`}
              disabled={pending}
              title={`Anota una transferencia de ${fmt(deuda, r.moneda)} con fecha de hoy`}
              onClick={() =>
                run(() => pagarRestoAction(per, r.propietario, deuda, hoy()))
              }
            >
              Marcar pagado
            </button>
          )}
          <button className={btn} onClick={onToggle} aria-expanded={abierto}>
            {abierto ? "Ocultar" : "Detalle"}
          </button>
        </td>
      </tr>
      {abierto && (
        <tr className="border-b border-line bg-bg">
          <td colSpan={7} className="px-4 pb-5 pt-1">
            <Detalle r={r} per={per} base={base} pending={pending} run={run} />
          </td>
        </tr>
      )}
    </Fragment>
  );
}

function Detalle({
  r,
  per,
  base,
  pending,
  run,
}: {
  r: PagoRow;
  per: string;
  base: { periodo: string; propietario: string; moneda: string; deptos: string[] };
  pending: boolean;
  run: Run;
}) {
  const [monto, setMonto] = useState("");
  const [fecha, setFecha] = useState(hoy());
  const [manual, setManual] = useState("");
  const [nota, setNota] = useState(r.anotaciones);
  const [mail, setMail] = useState(r.mail);
  const [saludo, setSaludo] = useState(r.saludo);
  const [etiqueta, setEtiqueta] = useState(r.etiqueta);
  const nuevo = parseMonto(monto);
  const nuevoManual = parseMonto(manual);
  const saldoAplicado = r.transferencias.some((t) => t.tipo === "saldo_anterior");
  // Deuda anterior −500 (se pagó de más) equivale a 500 ya transferidos este mes.
  const saldo = -r.saldoAnterior;

  return (
    <div className="grid md:grid-cols-2 gap-x-8 gap-y-5 text-[13px]">
      <section className="flex flex-col gap-2">
        <h3 className="font-semibold">Transferencias</h3>
        {r.saldoAnterior !== 0 && !saldoAplicado && (
          <div className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-md bg-brand-gold-bg">
            <span>
              {saldo > 0
                ? `El mes pasado se transfirieron ${fmt(saldo, r.moneda)} de más.`
                : `Del mes pasado quedaron sin transferir ${fmt(-saldo, r.moneda)}.`}
            </span>
            <button
              className={btn}
              disabled={pending}
              onClick={() =>
                run(() => addTransferenciaAction(base, { monto: saldo, fecha: null, tipo: "saldo_anterior" }))
              }
            >
              {saldo > 0 ? "Descontar en este mes" : "Sumar a este mes"}
            </button>
          </div>
        )}
        {r.transferencias.length === 0 && <p className="text-ink2">Todavía no hay transferencias.</p>}
        <ul className="flex flex-col gap-1">
          {r.transferencias.map((t) => (
            <li key={t.id} className="flex items-center gap-3">
              <span className="tabular-nums font-medium min-w-[110px]">{fmt(t.monto, r.moneda)}</span>
              <span className="text-ink2">
                {t.tipo === "saldo_anterior" ? "Saldo del mes pasado" : fechaCorta(t.fecha)}
              </span>
              <button
                className="text-[12px] text-brand-red hover:underline disabled:opacity-50"
                disabled={pending}
                onClick={() => run(() => deleteTransferenciaAction(per, t.id))}
              >
                Quitar
              </button>
            </li>
          ))}
        </ul>
        <form
          className="flex flex-wrap gap-2 mt-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (nuevo)
              run(() => addTransferenciaAction(base, { monto: nuevo, fecha: fecha || null, tipo: "pago" }), () => setMonto(""));
          }}
        >
          <input
            className={`${inp} bg-card w-32`}
            inputMode="decimal"
            placeholder="Monto"
            aria-label="Monto transferido"
            value={monto}
            onChange={(e) => setMonto(e.target.value)}
          />
          <input
            type="date"
            className={`${inp} bg-card`}
            aria-label="Fecha de la transferencia"
            value={fecha}
            onChange={(e) => setFecha(e.target.value)}
          />
          <button className={btn} disabled={pending || !nuevo}>
            Agregar transferencia
          </button>
        </form>

        <h3 className="font-semibold mt-3">Monto a transferir</h3>
        <div className="flex flex-wrap items-center gap-2">
          <input
            className={`${inp} bg-card w-32`}
            inputMode="decimal"
            placeholder={r.monto != null ? fmt(r.monto, "").replace("$", "") : "Monto"}
            aria-label="Corregir monto a transferir"
            value={manual}
            onChange={(e) => setManual(e.target.value)}
          />
          <button
            className={btn}
            disabled={pending || nuevoManual == null}
            onClick={() => run(() => setMontoAction(base, nuevoManual), () => setManual(""))}
          >
            Corregir a mano
          </button>
          {r.montoManual && (
            <button className={btn} disabled={pending} onClick={() => run(() => setMontoAction(base, null))}>
              Volver al automático
            </button>
          )}
        </div>
        {r.montoManual && (
          <p className="text-ink2 text-[12px]">Este monto está puesto a mano: el cierre no lo cambia.</p>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="font-semibold">Contacto y anotaciones</h3>
        <Campo label="Mail (separá varios con coma)" v={mail} set={setMail} />
        <Campo label="Saludo" v={saludo} set={setSaludo} />
        <Campo label="Nombre en el asunto" v={etiqueta} set={setEtiqueta} />
        <p className="text-[12px] text-ink2">
          Asunto: {asuntoDe(per, etiqueta || r.deptos.join(" "))}
        </p>
        <button
          className={`${btn} self-start`}
          disabled={pending || (mail === r.mail && saludo === r.saludo && etiqueta === r.etiqueta)}
          onClick={() => run(() => saveContactoAction(per, { propietario: r.propietario, mail, saludo, etiqueta }))}
        >
          Guardar contacto
        </button>
        <label className="flex flex-col gap-1 mt-2">
          <span className="text-[12px] text-ink2">Anotaciones del mes (solo las ves vos, no van en el mail)</span>
          <textarea
            className={`${inp} bg-card`}
            rows={3}
            value={nota}
            onChange={(e) => setNota(e.target.value)}
          />
        </label>
        <button
          className={`${btn} self-start`}
          disabled={pending || nota.trim() === r.anotaciones}
          onClick={() => run(() => setAnotacionesAction(base, nota))}
        >
          Guardar anotación
        </button>
      </section>
    </div>
  );
}

function Campo({ label, v, set }: { label: string; v: string; set: (s: string) => void }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[12px] text-ink2">{label}</span>
      <input className={`${inp} bg-card`} value={v} onChange={(e) => set(e.target.value)} />
    </label>
  );
}

function ModalCierre({
  per,
  p,
  cambio,
  pending,
  onClose,
  onOk,
}: {
  per: string;
  p: Preview;
  cambio: boolean;
  pending: boolean;
  onClose: () => void;
  onOk: () => void;
}) {
  const tot = (m: string) =>
    p.completar.filter((f) => f.moneda === m).reduce((s, f) => s + Math.max(0, f.monto), 0);
  const raros = p.completar.filter((f) => f.monto <= 0);
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="cierre-t"
        className="bg-card rounded-xl border border-line w-full max-w-[620px] max-h-[88vh] flex flex-col shadow-lg text-[13px]"
      >
        <div className="px-5 pt-5 pb-3 flex flex-col gap-2">
          <h2 id="cierre-t" className="text-[17px] font-semibold">
            Cerrar {mesLabel(per)}
          </h2>
          {cambio && (
            <p className="px-3 py-2 rounded-md bg-brand-gold-bg">
              La planilla cambió mientras mirabas esto. Estos son los montos nuevos: revisalos de nuevo.
            </p>
          )}
          <p className="text-ink2">
            Se van a guardar {p.completar.length} montos: <strong>{fmt(tot("$"), "$")}</strong> en pesos y{" "}
            <strong>{fmt(tot("u$"), "u$")}</strong> en dólares. Salen de {p.filasLeidas} filas de{" "}
            {mesLabel(per)} en la planilla. Si te parecen pocas, fijate que no haya un filtro puesto.
          </p>
          {raros.length > 0 && (
            <p className="px-3 py-2 rounded-md bg-brand-red-bg text-brand-red">
              Dan cero o negativo: {raros.map((f) => f.propietario).join(", ")}.
            </p>
          )}
          {p.noTocar.length > 0 && (
            <div className="px-3 py-2 rounded-md bg-brand-gold-bg">
              No se tocan, aunque el informe da otro monto:
              <ul className="mt-1">
                {p.noTocar.map((f) => (
                  <li key={f.propietario}>
                    {f.propietario}: guardado {f.monto == null ? "sin monto" : fmt(f.monto, f.moneda)}, informe{" "}
                    {fmt(f.neto, f.moneda)} ({f.motivo === "manual" ? "puesto a mano" : "ya tiene transferencias"})
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <div className="overflow-y-auto border-y border-line px-5">
          <table className="w-full">
            <tbody>
              {p.completar.map((f) => (
                <tr key={f.propietario} className="border-b border-line/60 last:border-0">
                  <td className="py-1.5">{f.propietario}</td>
                  <td className="py-1.5 text-right text-ink2 tabular-nums">
                    {f.antes != null && `antes ${fmt(f.antes, f.moneda)}`}
                  </td>
                  <td className="py-1.5 text-right font-semibold tabular-nums">{fmt(f.monto, f.moneda)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {p.completar.length === 0 && <p className="py-6 text-ink2">Todos los montos ya están al día.</p>}
        </div>
        <div className="px-5 py-4 flex justify-end gap-2">
          <button className={btn} onClick={onClose} disabled={pending}>
            Cancelar
          </button>
          <button className={btnPri} onClick={onOk} disabled={pending}>
            {pending ? "Guardando…" : "Cerrar mes y completar"}
          </button>
        </div>
      </div>
    </div>
  );
}
