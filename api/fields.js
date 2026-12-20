import {respond,fetchTable} from '../serverless/supabase.js';
import {sourceStore} from '../serverless/source-store.js';

export default function handler(req,res){
    return respond(req,res,async()=>{
        const currency=process.env.LINGXING_CURRENCY||'USD';
        const store=sourceStore();
        const [mappings,...sources]=await Promise.all([
            fetchTable('field_mappings',{select:'web_field,lingxing_field,export_label'},150).catch(()=>null),
            ...['pp','op','inv'].map(source=>store.read(source,currency).catch(()=>({source,error:true})))
        ]);
        return res.status(200).json({mappings,sources});
    });
}
