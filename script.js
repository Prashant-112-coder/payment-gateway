const BACKEND_URL="/api/backend";
let activeProduct=null;
let currentUpiOrder=null;
let upiPoller=null;

async function api(path,options={}){
  const response=await fetch(BACKEND_URL+path,{...options,headers:{"Content-Type":"application/json",...(options.headers||{})},credentials:"include"});
  const type=response.headers.get("content-type")||"";
  const data=type.includes("application/json")?await response.json():{message:await response.text()};
  if(!response.ok) throw new Error(data.message||"Payment service error.");
  return data;
}
function checkoutFeedback(message,state=""){const el=document.getElementById("checkoutFeedback");if(el){el.textContent=message;el.dataset.state=state;}}
function status(message,state=""){
  const el=document.getElementById("paymentStatus");
  if(el){el.textContent=message;el.dataset.state=state;}
}
function customer(){
  return {name:document.getElementById("customerName")?.value.trim()||"",email:document.getElementById("customerEmail")?.value.trim().toLowerCase()||""};
}
function validateCustomer(){
  const c=customer();
  if(!c.name) throw new Error("Please enter your name.");
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email)) throw new Error("Please enter a valid email address.");
  return c;
}
function tags(p){
  const tier=p.id.includes("85")?"85+ READY":p.id.includes("90")?"90+ READY":p.id.includes("95")?"95+ READY":"100 STRUCTURE";
  return [tier,"ATS-FRIENDLY","EDITABLE"];
}
function renderProducts(products){
  const grid=document.getElementById("productGrid");
  if(!grid)return;
  grid.setAttribute("aria-busy","false");grid.innerHTML="";
  const accents=["#536dfe","#0f766e","#334155","#7c3aed","#0369a1","#111827","#6d7cff"];
  products.forEach((p,i)=>{
    const t=tags(p);const card=document.createElement("article");
    card.className="catalog-card";card.style.setProperty("--card-accent",accents[i%accents.length]);
    const safeName=document.createElement("h3");safeName.textContent=p.name;
    const desc=document.createElement("p");desc.textContent=p.description;
    card.innerHTML='<div class="corner-tag">'+t[0]+'</div><div class="catalog-preview"><div class="paper-preview"><div class="p-head"></div><div class="p-line accent"></div><div class="p-line"></div><div class="p-line short"></div><div class="p-line"></div><div class="p-line short"></div></div></div><div class="catalog-content"><div class="catalog-kicker">RESUMECRAFT ORIGINAL</div><div class="catalog-title-slot"></div><div class="catalog-description-slot"></div><div class="catalog-tags">'+t.map(x=>"<span>✓ "+x+"</span>").join("")+'</div><div class="catalog-footer"><div class="catalog-price"><small>PER TEMPLATE</small><strong>₹49</strong></div><button class="primary-btn catalog-buy" type="button">Buy template →</button></div></div>';
    card.querySelector(".catalog-title-slot").replaceWith(safeName);
    card.querySelector(".catalog-description-slot").replaceWith(desc);
    card.querySelector(".catalog-buy").onclick=()=>choosePayment(p);
    grid.appendChild(card);
  });
}
async function loadProducts(){
  const grid=document.getElementById("productGrid");
  try{if(grid)grid.setAttribute("aria-busy","true");const data=await api("/api/products",{method:"GET",headers:{}});if(!data.success)throw new Error("Could not load templates.");renderProducts(data.products);}
  catch(e){if(grid){grid.setAttribute("aria-busy","false");grid.innerHTML='<div class="catalog-empty"></div>';grid.querySelector(".catalog-empty").textContent=e.message;}}
}
function openModal(id){
  const el=document.getElementById(id);if(!el)return;
  el.classList.add("show");el.setAttribute("aria-hidden","false");
}
function hideModal(id){
  const el=document.getElementById(id);if(!el)return;
  el.classList.remove("show");el.setAttribute("aria-hidden","true");
}
function choosePayment(product){
  try{validateCustomer();}catch(e){status(e.message,"error");document.getElementById("customerName")?.focus();return;}
  activeProduct=product;
  document.getElementById("checkoutProductName").textContent=product.name;
  document.getElementById("checkoutAmount").textContent="₹49";
  document.getElementById("upiFlow").hidden=true;
  document.getElementById("paymentChoices").hidden=false;
  status("");
  openModal("checkoutModal");
}
function closeCheckout(){
  if(upiPoller){clearInterval(upiPoller);upiPoller=null;}
  hideModal("checkoutModal");currentUpiOrder=null;
}
function setCheckoutBusy(busy){
  document.querySelectorAll("#paymentChoices button").forEach(b=>b.disabled=busy);
}
async function startRazorpay(){
  let c;try{c=validateCustomer();}catch(e){status(e.message,"error");return;}
  setCheckoutBusy(true);checkoutFeedback("Connecting to Razorpay…","loading");status("Preparing secure Razorpay checkout…","loading");
  try{
    const key=await api("/api/razorpay-key",{method:"GET",headers:{}});
    const order=await api("/create-order",{method:"POST",headers:{"X-Idempotency-Key":crypto.randomUUID?crypto.randomUUID():"rc_"+Date.now()},body:JSON.stringify({productId:activeProduct.id,customer:c})});
    if(typeof Razorpay==="undefined")throw new Error("Razorpay Checkout did not load. Refresh and try again.");
    const checkout=new Razorpay({
      key:key.key,amount:order.order.amount,currency:order.order.currency,name:"ResumeCraft",
      description:activeProduct.name,order_id:order.order.id,prefill:{name:c.name,email:c.email},
      notes:{productId:activeProduct.id},theme:{color:"#6d7cff"},
      handler:async function(payment){
        status("Payment received. Verifying with Razorpay…","loading");
        try{
          const verified=await api("/verify-payment",{method:"POST",body:JSON.stringify({
            razorpay_order_id:payment.razorpay_order_id,razorpay_payment_id:payment.razorpay_payment_id,razorpay_signature:payment.razorpay_signature
          })});
          closeCheckout();showSuccess(verified.orderNumber||verified.orderId,verified.paymentId,verified.amount,verified.downloadUrl);
          status("Razorpay payment verified.","success");
        }catch(e){status("Payment may have succeeded, but verification is pending. Keep your Razorpay payment ID: "+payment.razorpay_payment_id,"error");}
        setCheckoutBusy(false);
      },
      modal:{ondismiss:()=>{setCheckoutBusy(false);status("Checkout closed. You can try again.","");}}
    });
    checkout.on("payment.failed",e=>{setCheckoutBusy(false);status(e?.error?.description||"Payment failed. Please retry.","error");});
    checkout.open();checkoutFeedback("Razorpay checkout opened. Complete payment in the secure window.","success");
  }catch(e){checkoutFeedback("Razorpay could not start: "+e.message,"error");status(e.message,"error");setCheckoutBusy(false);}
}
async function startUpi(){
  let c;try{c=validateCustomer();}catch(e){status(e.message,"error");return;}
  setCheckoutBusy(true);checkoutFeedback("Creating your UPI payment request…","loading");status("Creating your UPI payment request…","loading");
  try{
    const data=await api("/upi/create-intent",{method:"POST",body:JSON.stringify({productId:activeProduct.id,customer:c})});
    currentUpiOrder={orderNumber:data.orderNumber,accessToken:data.accessToken};
    document.getElementById("upiPayee").textContent=data.payeeName+" · "+data.upiId;
    document.getElementById("upiOrderNumber").textContent=data.orderNumber;
    document.getElementById("upiAmount").textContent="₹"+(data.amount/100).toFixed(2);
    document.getElementById("upiReference").value="";
    document.getElementById("upiPaymentMessage").textContent="Scan the QR or open your UPI app. Include the order reference in the payment note if your app allows it.";
    document.getElementById("upiQrCanvas").innerHTML="";
    document.getElementById("upiOpenApp").onclick=()=>{window.location.href=data.upiUri;};
    if(window.QRCode&&typeof QRCode.toCanvas==="function"){
      const canvas=document.createElement("canvas");
      await QRCode.toCanvas(canvas,data.upiUri,{width:210,margin:2});
      document.getElementById("upiQrCanvas").appendChild(canvas);
    }else{
      document.getElementById("upiQrCanvas").textContent="QR generator did not load. Use Open UPI app instead.";
    }
    document.getElementById("paymentChoices").hidden=true;
    document.getElementById("upiFlow").hidden=false;
    status("UPI payment request created. Complete the payment and submit the UTR.","loading");checkoutFeedback("UPI request created. Scan the QR code or open your UPI app.","success");
  }catch(e){
    const message=document.getElementById("upiPaymentMessage");
    if(message)message.textContent="UPI could not start: "+e.message;
    status("UPI could not start: "+e.message,"error");checkoutFeedback("UPI could not start: "+e.message,"error");
    document.getElementById("paymentChoices").hidden=false;
    document.getElementById("upiFlow").hidden=true;
  }
  finally{setCheckoutBusy(false);}
}
async function submitUtr(){
  if(!currentUpiOrder)return;
  const utr=document.getElementById("upiReference").value.trim();
  const button=document.getElementById("submitUtrButton");button.disabled=true;
  try{
    const result=await api("/upi/submit",{method:"POST",body:JSON.stringify({...currentUpiOrder,utr})});
    document.getElementById("upiPaymentMessage").textContent=result.message;
    status(result.message,"loading");
    startUpiPolling();
  }catch(e){document.getElementById("upiPaymentMessage").textContent=e.message;status(e.message,"error");}
  finally{button.disabled=false;}
}
async function checkUpiStatus(){
  if(!currentUpiOrder)return;
  try{
    const data=await api("/upi/status",{method:"POST",body:JSON.stringify(currentUpiOrder)});
    if(data.status==="APPROVED"&&data.downloadUrl){
      if(upiPoller){clearInterval(upiPoller);upiPoller=null;}
      closeCheckout();showSuccess(data.orderNumber,"UPI payment verified",data.amount,data.downloadUrl);
      status("UPI payment verified. Your template is ready.","success");
    }else{
      const msg=data.status==="SUBMITTED"?"UTR received. Waiting for manual payment verification.":data.status==="REJECTED"?"Payment reference was not approved. Contact support or submit a corrected UTR.":"Waiting for payment and UTR submission.";
      document.getElementById("upiPaymentMessage").textContent=msg;
      status(msg,"loading");
    }
  }catch(e){document.getElementById("upiPaymentMessage").textContent=e.message;}
}
function startUpiPolling(){
  if(upiPoller)clearInterval(upiPoller);
  checkUpiStatus();upiPoller=setInterval(checkUpiStatus,7000);
}
function showSuccess(orderId,paymentId,amount,downloadUrl){
  document.getElementById("orderId").textContent=orderId||"—";
  document.getElementById("paymentId").textContent=paymentId||"Verified";
  document.getElementById("amount").textContent=(Number(amount||4900)/100).toFixed(2);
  document.getElementById("date").textContent=new Date().toLocaleString();
  const button=document.getElementById("downloadButton");
  button.hidden=!downloadUrl;button.disabled=!downloadUrl;
  button.onclick=()=>{if(downloadUrl)window.location.href=downloadUrl;};
  openModal("successModal");
}
function closeModal(){hideModal("successModal");}
function scrollToProduct(){document.getElementById("products")?.scrollIntoView({behavior:"smooth",block:"start"});}
const razorpayButton=document.getElementById("razorpayChoice");if(razorpayButton)razorpayButton.onclick=startRazorpay;
const upiButton=document.getElementById("upiChoice");if(upiButton)upiButton.onclick=startUpi;
// Expose checkout handlers for the explicit inline fallback in the HTML.
window.startUpi=startUpi;
document.getElementById("submitUtrButton")?.addEventListener("click",submitUtr);
document.getElementById("checkUpiStatusButton")?.addEventListener("click",checkUpiStatus);
document.addEventListener("keydown",e=>{if(e.key==="Escape"){closeModal();closeCheckout();}});
if(document.readyState==="loading"){document.addEventListener("DOMContentLoaded",loadProducts,{once:true});}else{loadProducts();}
