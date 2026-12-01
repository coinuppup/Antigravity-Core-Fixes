"""Copy existing OS transport proxy settings to the official app process only."""
import os
import re
import subprocess
import sys

def mac_proxy_values(text):
    values={}
    for key in ('HTTPEnable','HTTPPort','HTTPProxy','HTTPSEnable','HTTPSPort','HTTPSProxy','SOCKSEnable','SOCKSPort','SOCKSProxy'):
        match=re.search(r'^\s*'+key+r'\s*:\s*(.+)$',text,re.M)
        if match:values[key]=match.group(1).strip()
    result={}
    for prefix,key,scheme in [('HTTP','HTTP_PROXY','http'),('HTTPS','HTTPS_PROXY','http'),('SOCKS','ALL_PROXY','socks5h')]:
        host=values.get(prefix+'Proxy','');port=values.get(prefix+'Port','')
        if values.get(prefix+'Enable')=='1' and host and port.isdigit() and 0<int(port)<65536:
            if ':' in host and not host.startswith('['):host='['+host+']'
            result[key]=scheme+'://'+host+':'+port
    return result

def windows_proxy_values(enabled,server):
    if not enabled or not isinstance(server,str):return {}
    entries=dict(part.split('=',1) for part in server.split(';') if '=' in part)
    if not entries:entries={'http':server,'https':server}
    result={}
    for name,key in [('http','HTTP_PROXY'),('https','HTTPS_PROXY'),('socks','ALL_PROXY')]:
        value=entries.get(name,'').strip()
        if value:result[key]=value if '://' in value else ('socks5h://' if name=='socks' else 'http://')+value
    return result

def system_proxy_environment(platform=None):
    platform=platform or sys.platform
    try:
        if platform=='darwin':
            completed=subprocess.run(['/usr/sbin/scutil','--proxy'],capture_output=True,text=True,timeout=3,check=True)
            return mac_proxy_values(completed.stdout)
        if platform=='win32':
            import winreg
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER,r'Software\Microsoft\Windows\CurrentVersion\Internet Settings') as key:
                return windows_proxy_values(winreg.QueryValueEx(key,'ProxyEnable')[0],winreg.QueryValueEx(key,'ProxyServer')[0])
    except (OSError,subprocess.SubprocessError):pass
    return {}

def launch_environment(environ=None,system=None):
    env=dict(os.environ if environ is None else environ)
    for key in ('ELECTRON_RUN_AS_NODE','NODE_OPTIONS','NODE_PATH','ELECTRON_EXTRA_LAUNCH_ARGS'):env.pop(key,None)
    system=system_proxy_environment() if system is None else system
    for key in ('HTTP_PROXY','HTTPS_PROXY','ALL_PROXY'):
        value=env.get(key) or env.get(key.lower()) or system.get(key)
        if value:env[key]=env[key.lower()]=value
    no_proxy=list(dict.fromkeys(part.strip() for part in (env.get('NO_PROXY') or env.get('no_proxy') or '').split(',') if part.strip()))
    for host in ('localhost','127.0.0.1','::1'):
        if host not in no_proxy:no_proxy.append(host)
    env['NO_PROXY']=env['no_proxy']=','.join(no_proxy)
    return env

def with_macos_environment(command,env):
    if command[0]!='/usr/bin/open':return command
    # LaunchServices does not inherit an ordinary subprocess env automatically.
    index=command.index('--args') if '--args' in command else len(command)
    arguments=[]
    for key in ('HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','NO_PROXY','http_proxy','https_proxy','all_proxy','no_proxy'):
        if key in env:arguments.extend(['--env',key+'='+env[key]])
    return command[:index]+arguments+command[index:]
