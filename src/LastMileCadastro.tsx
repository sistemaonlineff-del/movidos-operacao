import { FormEvent, useState } from "react";
import { useNavigate } from "react-router-dom";
import DropDocuments from "./DropDocuments";
import ContractTemplateManager from "./ContractTemplateManager";
import { supabase } from "./lib/supabase";
import { PIX_KEY_TYPES, VEHICLE_TYPES } from "./dropOptions";
import PostalCodeLookup from "./PostalCodeLookup";

const days = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const initial = { name:"", cpf:"", address:"", address_number:"", neighborhood:"", municipality:"", state:"SP", postal_code:"", phone:"", alternate_phone:"", email:"", pix_key:"", pix_holder_name:"", pix_key_type:"", vehicle_type:"", vehicle_plate:"", cnh_issued_at:"", cnh_registration:"", bank_name:"", bank_branch:"", bank_account:"", work_days:[] as string[], cnpj:"", state_registration:"", legal_name:"", trade_name:"", company_address:"", company_address_number:"", company_neighborhood:"", company_municipality:"", company_state:"SP", company_postal_code:"" };

export default function LastMileCadastro() {
  const nav = useNavigate(); const [values,setValues] = useState(initial); const [id,setId] = useState<string | null>(null); const [saving,setSaving]=useState(false); const [message,setMessage]=useState("");
  const [saveError,setSaveError]=useState(false);
  const put=<K extends keyof typeof initial>(field:K,value:typeof initial[K])=>setValues(current=>({...current,[field]:value}));
  const submit=async(event:FormEvent)=>{event.preventDefault(); if(!supabase || saving)return;
    setSaveError(true);setMessage("");
    if(!values.name.trim()){setMessage("Informe o nome.");return}
    if(values.vehicle_type && !VEHICLE_TYPES.includes(values.vehicle_type)){setMessage("Selecione um tipo de veículo válido.");return}
    setSaving(true);
    try {
      const payload={...values, cnh_issued_at:values.cnh_issued_at||null, vehicle_type:values.vehicle_type || null, pix_key_type:values.pix_key_type || null, registration_type:"last_mile", work_days:values.work_days.join(", ")};
      const query=id ? supabase.from("drops").update(payload).eq("id",id) : supabase.from("drops").insert({...payload,status:"INTERESSADO"});
      const {data,error}=await query.select().single();
      if(error)throw error;
      if(!data?.id)throw new Error("O banco não confirmou o salvamento do cadastro.");
      setId(data.id);setSaveError(false);setMessage("Cadastro Last Mile salvo. Agora você pode anexar contratos e distratos.");
    } catch(error) {
      const detail = error && typeof error === "object" && "message" in error ? String(error.message) : "Confira sua conexão e tente novamente.";
      setMessage(`Não foi possível salvar o cadastro Last Mile. ${detail}`);
    } finally {setSaving(false)}
  };
  const input=(label:string,field:Exclude<keyof typeof values,"work_days">,type="text")=><label>{label}<input type={type} value={values[field]} onChange={e=>put(field,e.target.value)} /></label>;
  return <section className="cadastro-form last-mile-cadastro"><form onSubmit={submit}><section className="form-section"><h3>Novo cadastro Last Mile</h3><div className="form-grid">
    {input("Nome","name")}{input("CPF","cpf")}{input("Telefone 1","phone")}{input("Telefone 2","alternate_phone")}{input("E-mail","email","email")}
    {input("Data de emissão da CNH","cnh_issued_at","date")}{input("Número de registro da CNH","cnh_registration")}
    {input("Banco","bank_name")}{input("Agência","bank_branch")}{input("Número da conta","bank_account")}
    {input("Chave PIX","pix_key")} {input("Nome da chave PIX","pix_holder_name")}<label>Tipo de chave PIX<select value={values.pix_key_type} onChange={e=>put("pix_key_type",e.target.value)}><option value="">Selecionar</option>{PIX_KEY_TYPES.map(type=><option key={type} value={type}>{type}</option>)}</select></label>
    <label>Tipo de veículo<select value={values.vehicle_type} onChange={e=>put("vehicle_type",e.target.value)}><option value="">Selecionar</option>{VEHICLE_TYPES.map(type=><option key={type} value={type}>{type}</option>)}</select></label>{input("Placa do veículo","vehicle_plate")}
  </div></section><section className="form-section"><h3>Endereço</h3><div className="form-grid">{input("Endereço","address")}{input("Número do endereço","address_number")}{input("Bairro","neighborhood")}{input("Cidade","municipality")} {input("Estado","state")} <PostalCodeLookup value={values.postal_code} onChange={value=>put("postal_code",value)} address={{street:values.address,neighborhood:values.neighborhood,city:values.municipality,state:values.state}} onAddress={address=>setValues(current=>({...current,address:address.street,neighborhood:address.neighborhood,municipality:address.city,state:address.state}))}/><fieldset className="full last-mile-work-days"><legend>Dias que vai trabalhar</legend>{days.map(day=><label key={day} className="check"><input type="checkbox" checked={values.work_days.includes(day)} onChange={e=>put("work_days",e.target.checked?[...values.work_days,day]:values.work_days.filter(value=>value!==day))}/>{day}</label>)}</fieldset></div></section><section className="form-section"><h3>Dados da empresa</h3><div className="form-grid">{input("CNPJ","cnpj")}{input("IE","state_registration")}{input("Razão social","legal_name")}{input("Nome fantasia","trade_name")}{input("Rua","company_address")}{input("Número","company_address_number")}{input("Bairro","company_neighborhood")}{input("Cidade","company_municipality")}{input("UF","company_state")}<PostalCodeLookup value={values.company_postal_code} onChange={value=>put("company_postal_code",value)} address={{street:values.company_address,neighborhood:values.company_neighborhood,city:values.company_municipality,state:values.company_state}} onAddress={address=>setValues(current=>({...current,company_address:address.street,company_neighborhood:address.neighborhood,company_municipality:address.city,company_state:address.state}))}/></div></section>
  <DropDocuments dropId={id}/><ContractTemplateManager scope="last_mile"/>
  {message&&<p className={saveError?"error":"form-message"} role={saveError?"alert":"status"}>{message}</p>}<div className="modal-actions"><button type="button" disabled={saving} onClick={()=>nav("/cadastros/last-mile")}>Cancelar</button><button className="primary compact" disabled={saving}>{saving?"Salvando…":id?"Salvar alterações":"Salvar cadastro Last Mile"}</button></div></form></section>
}
