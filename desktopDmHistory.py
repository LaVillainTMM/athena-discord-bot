"""Read-only display of a verified user's Discord bot messages."""

import re
from datetime import datetime

ID = re.compile(r'[0-9]{17,20}')


def call(api, request, oauth, cursor=None):
    if (
        not isinstance(oauth, str)
        or not oauth
        or oauth.startswith('athena_')
    ):
        raise PermissionError('Discord login required')

    if cursor is not None and (
        not isinstance(cursor, str)
        or not ID.fullmatch(cursor)
    ):
        raise ValueError('Invalid DM cursor')

    result = request(
        api+'/api/client/discord-dm-history',
        {'cursor':cursor,'consent':True},
        oauth
    )

    if (
        not isinstance(result,dict)
        or set(result)!={'messages','nextCursor','scanned'}
    ):
        raise ValueError('Invalid DM response')

    rows=result['messages']
    more=result['nextCursor']
    n=result['scanned']

    if (
        type(n) is not int
        or not 0<=n<=25
        or not isinstance(rows,list)
        or len(rows)>n
        or (
            more is not None and (
                not isinstance(more,str)
                or not ID.fullmatch(more)
                or n!=25
                or (
                    cursor is not None
                    and int(more)>=int(cursor)
                )
            )
        )
    ):
        raise ValueError('Invalid DM page')

    for row in rows:
        if (
            not isinstance(row,dict)
            or set(row)!={'speaker','at','text','truncated'}
            or row['speaker'] not in ('owner','athena')
            or not isinstance(row['text'],str)
            or not 1<=len(row['text'])<=4000
            or type(row['truncated']) is not bool
            or not isinstance(row['at'],str)
            or not 1<=len(row['at'])<=40
        ):
            raise ValueError('Invalid DM row')

        datetime.fromisoformat(
            row['at'].replace('Z','+00:00')
        )

    return result


def format_page(page):
    lines=[
        'Direct Discord DM history '
        '(text only, newest page first):'
    ]

    for row in reversed(page['messages']):
        name='You' if row['speaker']=='owner' else 'Athena'

        lines.append(
            row['at']+' | '+name+': '+row['text']+
            (' [truncated]' if row['truncated'] else '')
        )

    if not page['messages']:
        lines.append('No text messages in this page.')

    lines.append(
        'Type Older Discord DM history for the next page.'
        if page['nextCursor']
        else 'End of available Discord DM history.'
    )

    return '\n\n'.join(lines)

def import_page(api,request,oauth,cursor=None):
    if not isinstance(oauth,str) or not oauth or oauth.startswith('athena_'):
        raise PermissionError('Discord login required')
    if cursor is not None and (not isinstance(cursor,str) or not ID.fullmatch(cursor)):
        raise ValueError('Invalid DM import cursor')
    result=request(api+'/api/client/import-discord-dm-history',{'cursor':cursor,'consent':True},oauth)
    numbers=('scanned','eligible','saved','already','failed')
    if not isinstance(result,dict) or set(result)!=set(numbers)|{'nextCursor'} or any(type(result[k]) is not int or not 0<=result[k]<=25 for k in numbers) or result['eligible']>result['scanned'] or sum(result[k] for k in ('saved','already','failed'))!=result['eligible']:
        raise ValueError('Invalid DM import result')
    if result['nextCursor'] is not None and (not isinstance(result['nextCursor'],str) or not ID.fullmatch(result['nextCursor'])):
        raise ValueError('Invalid DM import cursor')
    return result
